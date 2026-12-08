import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { providerKey, resolveAIModel } from "./ai-models";
import { reuseInstructions, type ReuseMode, type EmailLanguage } from "./email-reuse";
import type { AISelection } from "./ai-model-types";

const SYSTEM_PROMPT = `You are an expert email newsletter writer. Generate a complete HTML email based on the user's topic.

Rules:
- Output the subject line on the FIRST line as: Subject: <subject here>
- Then a blank line
- Then the full HTML email body
- Output RAW HTML only. Do NOT wrap the output in markdown code fences (no \`\`\`html, no \`\`\`, no backticks at all).
- Do NOT include any explanatory text, preamble, or trailing comments — only the Subject line and the HTML body.
- Do not invent unsubscribe links or ask recipients to reply to unsubscribe. The sending service appends a working recipient-specific unsubscribe footer.
- Use inline CSS styles only (no <style> tags, no external CSS)
- Use a centered layout with max-width 600px
- Keep the design clean, modern, and professional
- Use a pleasant color scheme
- Make text readable with proper line-height and font sizing
- The HTML should render well across all email clients
- Write in the same language as the user's prompt`;

const PERSONALIZED_ADDITION = `
- IMPORTANT: Use {{name}} as a placeholder for the recipient's name. For example, start with a greeting like "안녕하세요 {{name}}님" or "Hello {{name}}". Use {{name}} naturally wherever you would address the recipient by name. Do NOT replace {{name}} with any actual name — keep it exactly as {{name}}.`;

export interface ImageInput {
  url: string;
  description?: string;
}

const IMAGE_ADDITION = (images: ImageInput[]) => `
- IMAGES: The user has uploaded ${images.length} image(s). You MUST include ALL of them in the email as <img> tags with the EXACT URLs below.
- Each image has a description explaining what it shows and/or where/how it should be used. Place each image according to its description, and write surrounding content that directly relates to what the image shows.
- If an image has no description, infer its role from context (hero image, product shot, inline illustration) and position it naturally.
- Use inline styles on every <img>: style="max-width:100%; height:auto; display:block; margin: 20px auto; border-radius: 8px;"
- Wrap each image in a container with appropriate spacing. You may add a <figcaption>-style caption based on the description if it adds value.
- The email body must meaningfully reference or describe the content of the images — do not just attach them without context.
- REMINDER: Even with images, the very first line of your output MUST still be "Subject: <subject>" followed by a blank line, then the HTML. Do not skip the subject line.

Images provided:
${images.map((img, i) => `  [Image ${i + 1}]
    URL: ${img.url}
    ${img.description ? `Description / Intent: ${img.description}` : `Description: (none — infer from context)`}`).join("\n\n")}`;

interface GenerateOptions extends AISelection {
  imagePlacementInstructions?: string;
  reuse?: { mode: ReuseMode; language: EmailLanguage };
  useName?: boolean;
  images?: ImageInput[];
}

function buildSystemPrompt(options: GenerateOptions): string {
  let prompt = SYSTEM_PROMPT;
  if (options.useName) prompt += PERSONALIZED_ADDITION;
  if (options.images && options.images.length > 0) {
    prompt += IMAGE_ADDITION(options.images);
  }
  if (options.reuse) prompt += "\n" + reuseInstructions(options.reuse.mode, options.reuse.language);
  if (options.imagePlacementInstructions) prompt += options.imagePlacementInstructions;
  return prompt;
}

function getOpenAIOptions(model: string, task: "generate" | "edit") {
  const reasoning = Number(model.match(/^gpt-(\d+)/)?.[1] || 0) >= 5;
  return {
    model,
    max_output_tokens: reasoning
      ? (task === "generate" ? 16384 : 8192)
      : (task === "generate" ? 4096 : 2048),
    ...(reasoning ? { reasoning: { effort: "low" as const } } : {}),
  };
}

async function generateWithOpenAI(prompt: string, systemPrompt: string, model: string): Promise<ReadableStream> {
  const client = new OpenAI({ apiKey: providerKey("openai") });
  const stream = await client.responses.create({
    ...getOpenAIOptions(model, "generate"),
    instructions: systemPrompt,
    input: prompt,
    stream: true,
    store: false,
  });
  const encoder = new TextEncoder();
  let cancelled = false;

  return new ReadableStream({
    async start(controller) {
      try {
        let completed = false;
        for await (const event of stream) {
          if (cancelled) return;
          if (event.type === "response.output_text.delta") {
            controller.enqueue(encoder.encode(event.delta));
          } else if (event.type === "response.completed") {
            completed = true;
          } else if (event.type === "error" || event.type === "response.failed") {
            throw new Error("OpenAI email generation failed. Please try again.");
          } else if (event.type === "response.incomplete") {
            throw new Error("OpenAI email generation was incomplete. Please try a shorter request.");
          } else if (event.type === "response.refusal.delta") {
            throw new Error("OpenAI could not fulfill this email request.");
          }
        }
        if (cancelled) return;
        if (!completed) throw new Error("OpenAI stream ended before completion.");
        controller.close();
      } catch (error) {
        if (!cancelled) controller.error(error);
      } finally {
        stream.controller.abort();
      }
    },
    cancel() {
      cancelled = true;
      stream.controller.abort();
    },
  });
}

async function generateWithGemini(prompt: string, systemPrompt: string, model: string): Promise<ReadableStream> {
  const ai = new GoogleGenAI({ apiKey: providerKey("gemini")! });
  // Start the request before sending HTTP 200 so access/quota errors reach the UI.
  const stream = await ai.models.generateContentStream({
    model,
    contents: `${systemPrompt}\n\n${prompt}`,
  });
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      try {
        let hasText = false;
        for await (const chunk of stream) {
          const reason = chunk.candidates?.[0]?.finishReason;
          if (reason && reason !== "STOP") throw new Error("Gemini could not complete this email. Please try another request.");
          const text = chunk.text;
          if (text) {
            hasText = true;
            controller.enqueue(encoder.encode(text));
          }
        }
        if (!hasText) throw new Error("Gemini returned no email content.");
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}

export async function generateEmailStream(
  prompt: string,
  options: GenerateOptions = {}
): Promise<ReadableStream> {
  const { provider, model } = await resolveAIModel(options);
  const systemPrompt = buildSystemPrompt(options);

  if (provider === "openai") {
    return generateWithOpenAI(prompt, systemPrompt, model);
  } else {
    return generateWithGemini(prompt, systemPrompt, model);
  }
}

const EDIT_SYSTEM_PROMPT = `You are an expert email content editor. The user will provide you with a snippet of text (selection) from a larger email and an instruction describing how to modify it.

Rules:
- Output ONLY the replacement text for the selection — nothing else.
- Do NOT include any preamble, explanation, or surrounding context.
- Do NOT wrap output in markdown code fences or backticks.
- Keep the same language as the original selection.
- Preserve ALL HTML tags that were present in the selection. <img>, <a>, <table>, <tr>, <td>, <br>, <hr>, inline style attributes, and existing CSS must be kept EXACTLY as in the original. If the instruction is about text, modify only text content between tags.
- If the selection contains <img> tags, the same <img> tags (same src, alt, style, etc.) MUST appear in your output. Do not drop, replace, or rewrite the src URL.
- If the selection was plain text, return plain text. If it contained HTML, return HTML.
- Match the tone, style, and formality of the original.
- {{name}} placeholders MUST remain exactly as {{name}} — do not replace them.`;

async function editWithOpenAI(selection: string, instruction: string, model: string): Promise<string> {
  const client = new OpenAI({ apiKey: providerKey("openai") });
  const userMessage = `Original selection:\n---\n${selection}\n---\n\nInstruction: ${instruction}\n\nProvide only the replacement text.`;
  const response = await client.responses.create({
    ...getOpenAIOptions(model, "edit"),
    instructions: EDIT_SYSTEM_PROMPT,
    input: userMessage,
    store: false,
  });
  if (response.status !== "completed" || !response.output_text.trim()) {
    throw new Error("OpenAI could not complete the edit. Please try again.");
  }
  return response.output_text;
}

async function editWithGemini(selection: string, instruction: string, model: string): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: providerKey("gemini")! });
  const userMessage = `Original selection:\n---\n${selection}\n---\n\nInstruction: ${instruction}\n\nProvide only the replacement text.`;
  const response = await ai.models.generateContent({
    model,
    contents: `${EDIT_SYSTEM_PROMPT}\n\n${userMessage}`,
  });
  if (!response.text?.trim() || (response.candidates?.[0]?.finishReason && response.candidates[0].finishReason !== "STOP")) {
    throw new Error("Gemini could not complete the edit. Please try again.");
  }
  return response.text;
}

export async function editSelection(selection: string, instruction: string, options: AISelection = {}): Promise<string> {
  const { provider, model } = await resolveAIModel(options);
  const result = provider === "openai"
    ? await editWithOpenAI(selection, instruction, model)
    : await editWithGemini(selection, instruction, model);
  // Strip any residual code fences just in case
  return result
    .replace(/^\s*```[a-zA-Z]*\s*\n?/, "")
    .replace(/\n?\s*```\s*$/, "")
    .trim();
}

export function getActiveProvider(): string {
  return providerKey("openai") ? "openai" : providerKey("gemini") ? "gemini" : "none";
}
