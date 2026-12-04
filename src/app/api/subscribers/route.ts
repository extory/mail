import { withAuth } from "@/lib/api-auth";
import { readPage } from "@/lib/server-pagination";
import { NextRequest } from "next/server";
import { getSubscribers, querySubscribers, addSubscriber, updateSubscriberGroups, isEmailSuppressed, getUnsubscribedEmails } from "@/lib/db";
import { isValidEmail, sanitizeString } from "@/lib/validation";

export const GET = withAuth(async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("status") === "unsubscribed") return Response.json(getUnsubscribedEmails());
  const search = request.nextUrl.searchParams.get("search") || undefined;
  const groupParam = request.nextUrl.searchParams.get("groupId");
  const groupId = groupParam !== null ? Number(groupParam) : undefined;
  if (request.nextUrl.searchParams.has("page")) return Response.json(querySubscribers(search, groupId, readPage(request.nextUrl.searchParams)));
  const subscribers = getSubscribers(search, groupId);
  return Response.json(subscribers);
});

function parseGroupIds(input: unknown): number[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
  }
  // Backward compat: single value
  const n = Number(input);
  return Number.isFinite(n) && n > 0 ? [n] : [];
}

export const POST = withAuth(async function POST(request: NextRequest) {
  const { email, name, groupIds, groupId } = await request.json();
  if (!email || !isValidEmail(email)) {
    return Response.json({ error: "Valid email is required" }, { status: 400 });
  }
  if (isEmailSuppressed(email)) return Response.json({ error: "email_unsubscribed" }, { status: 409 });
  const safeName = name ? sanitizeString(name, 200) : undefined;
  const ids = parseGroupIds(groupIds ?? groupId);
  const subscriber = addSubscriber(email, safeName, ids);
  return Response.json(subscriber);
});

export const PATCH = withAuth(async function PATCH(request: NextRequest) {
  const { id, groupIds, groupId } = await request.json();
  if (!id) {
    return Response.json({ error: "Subscriber ID is required" }, { status: 400 });
  }
  const ids = parseGroupIds(groupIds ?? groupId);
  updateSubscriberGroups(id, ids);
  return Response.json({ success: true });
});
