import { imageLayout, type ImageLayout } from './image-layout';
import { appendEmailContent } from './email-content-addition';

export interface PromptImage {
  tag?: string;
  url: string;
  description?: string;
  layout?: ImageLayout;
}
export class ImageTagError extends Error {}
export const imageTag = (index: number) => `img${String(index).padStart(2,'0')}`;

export function parsePromptImages(value: unknown): PromptImage[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new ImageTagError('이미지는 최대 50개까지 등록할 수 있습니다.');
  const tags = new Set<string>();
  return value.map(item => {
    if (!item || typeof item.url !== 'string' || !/^\/uploads\/[a-zA-Z0-9-]+\.(png|jpg|jpeg|gif|webp)$/.test(item.url) ||
        (item.description !== undefined && (typeof item.description !== 'string' || item.description.length > 1000))) throw new ImageTagError('이미지 정보를 확인해 주세요.');
    if (item.tag !== undefined && (typeof item.tag !== 'string' || !/^img\d{2,6}$/.test(item.tag) || tags.has(item.tag))) throw new ImageTagError('이미지 태그가 잘못되었거나 중복되었습니다.');
    if (item.tag) tags.add(item.tag);
    return {url:item.url,tag:item.tag,description:item.description || '',layout:imageLayout(item.layout)};
  });
}

export function prepareImageTags(prompt: string, images: PromptImage[]) {
  const slots: {marker:string;image:PromptImage}[] = [];
  const taggedPrompt = prompt.replace(/\(img\d+\)/gi, token => {
    const tag = token.slice(1,-1).toLowerCase();
    const image = images.find(img=>img.tag===tag);
    if (!image) throw new ImageTagError(`${token}에 해당하는 이미지가 없습니다. 이미지를 추가하거나 태그를 삭제해 주세요.`);
    const marker = `<!--mail-image:${slots.length}-->`;
    slots.push({marker,image});
    return marker;
  });
  const used = new Set(slots.map(slot=>slot.image.tag));
  const instructions = slots.length ? `\nIMAGE PLACEMENT CONTRACT:\nThe user placed image markers inside the writing brief. Expand the surrounding brief into email prose, preserving each marker at that exact logical position (after the preceding requested explanation and before the following section). Output each marker EXACTLY ONCE in the HTML body, in the listed order, as a standalone HTML comment between content blocks inside a td or div. Never put markers in attributes, a heading, subject, head, script, or style. Do not generate img tags or repeat the image elsewhere for these slots: the server inserts the actual images after generation. Marker position takes priority over any other placement instruction. Never invent facts about image contents; use the supplied description and user brief.\n${slots.map(s=>`${s.marker} Description: ${s.image.description || '(no description supplied)'}`).join('\n')}` : '';
  return {prompt:taggedPrompt,slots,instructions,untagged:images.filter(img=>!used.has(img.tag))};
}

export function insertTaggedImages(output: string, slots: ReturnType<typeof prepareImageTags>['slots'], baseUrl: string): string {
  if (!slots.length) return output;
  const found = [...output.matchAll(/<!--mail-image:\d+-->/g)];
  if (found.length !== slots.length || found.some((m,i)=>m[0]!==slots[i].marker)) throw new ImageTagError('이미지 위치가 정확히 생성되지 않았습니다. 다시 생성해 주세요.');
  for (const {marker,image} of slots) {
    const at=output.indexOf(marker);
    const prefix=output.slice(0,at);
    // Do not replace markers in attributes, comments, the subject, or non-body elements.
    if (!prefix.includes('\n') || prefix.lastIndexOf('<')>prefix.lastIndexOf('>') ||
        /<(head|script|style|title)\b[^>]*>(?:(?!<\/\1\s*>)[\s\S])*$/i.test(prefix)) throw new ImageTagError('이미지 위치를 확인할 수 없습니다. 다시 생성해 주세요.');
    const block=appendEmailContent('<body></body>','',[{url:image.url,description:image.description || '',layout:{...image.layout,placement:'after'}}],'end')
      .replace(/^<body>|<\/body>$/g,'')
      .replace(`src="${image.url}"`, `src="${new URL(image.url,baseUrl).href}"`);
    output=output.replace(marker,()=>block);
  }
  return output;
}
