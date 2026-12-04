import { withAuth } from "@/lib/api-auth";
import { getScheduledSends } from "@/lib/db";

export const GET = withAuth(async function GET() {
  const sends = getScheduledSends();
  return Response.json(sends);
});
