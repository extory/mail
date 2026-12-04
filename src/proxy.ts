import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken } from "./lib/session";
import { validRequestOrigin } from "./lib/request-security";

const protectedPaths = [
  "/dashboard",
  "/subscribers",
  "/groups",
  "/drafts",
  "/compose",
  "/history",
  "/invitations",
  "/scheduled",
  "/statistics",
  "/settings",
];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Older emails pointed one-click POSTs at the confirmation page.
  if (pathname === "/unsubscribe" && request.method === "POST") {
    const target = request.nextUrl.clone();
    target.pathname = "/api/unsubscribe";
    return NextResponse.rewrite(target);
  }

  if (pathname.startsWith("/api/") && pathname !== "/api/unsubscribe" && pathname !== "/api/webhooks/resend" && !validRequestOrigin(request)) {
    return NextResponse.json({error:"Forbidden"},{status:403});
  }

  const isProtected = protectedPaths.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  );

  const isProtectedApi = pathname.startsWith("/api/") &&
    !pathname.startsWith("/api/auth/") &&
    pathname !== "/api/unsubscribe" &&
    !pathname.startsWith("/api/webhooks/");

  if (!isProtected && !isProtectedApi) {
    return NextResponse.next();
  }

  const token = request.cookies.get("mail_session")?.value;
  if (!token) {
    if (isProtectedApi) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  try {
    if (!await verifySessionToken(token)) throw new Error("Invalid session");
    return NextResponse.next();
  } catch {
    if (isProtectedApi) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }
}

export const config = {
  matcher: [
    "/unsubscribe",
    "/dashboard/:path*",
    "/subscribers/:path*",
    "/groups/:path*",
    "/drafts/:path*",
    "/compose/:path*",
    "/history/:path*",
    "/invitations/:path*",
    "/scheduled/:path*",
    "/statistics/:path*",
    "/settings/:path*",
    "/api/:path*",
  ],
};
