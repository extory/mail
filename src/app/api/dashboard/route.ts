import { withAuth } from "@/lib/api-auth";
import { getDashboardData } from "@/lib/db";

export const GET = withAuth(async function GET() {
  return Response.json(getDashboardData());
});
