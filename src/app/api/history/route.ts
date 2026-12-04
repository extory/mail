import { withAuth } from "@/lib/api-auth";
import { getHistoryPage } from "@/lib/db";
import { readPage } from "@/lib/server-pagination";
export const GET = withAuth(async function GET(request: Request) {
  return Response.json(getHistoryPage(readPage(new URL(request.url).searchParams)));
});
