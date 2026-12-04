import { withAuth } from "@/lib/api-auth";
import { getActiveProvider } from "@/lib/ai";
import { getSubscriberCount } from "@/lib/db";

export const GET = withAuth(async function GET() {
  return Response.json({
    aiProvider: getActiveProvider(),
    subscriberCount: getSubscriberCount(),
  });
});
