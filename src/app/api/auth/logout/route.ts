import { withAuth } from "@/lib/api-auth";
import { signOut } from "@/lib/auth";

export const POST = withAuth(async function POST() {
  await signOut();
  return Response.json({ success: true });
});
