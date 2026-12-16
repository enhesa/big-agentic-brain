import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";

/** Next 16 request proxy (formerly middleware), Node runtime: the logic lives in lib/gate.ts. */
export default function proxy(req: Request) {
  return gate(req) ?? NextResponse.next();
}

/**
 * Every /api path and /mcp, except the two upload paths, /api/files and /api/files/up/<token>: for a
 * path the proxy matches, Next copies the whole request body into memory before the route runs (10 MB
 * by default, cut silently past that). A file upload must stream to disk instead, so those routes call
 * gate() themselves (so do the other /api/files routes).
 */
export const config = {
  matcher: [
    "/api",
    "/api/((?!files$|files/up/).*)",
    "/mcp",
    // Browser writes. GET pages on these prefixes also match; gate() lets them through.
    // Uploads stay out so Next does not buffer the body (see the comment above).
    "/me/:path*",
    "/memory/:path*",
    "/notify/:path*",
    "/feedback/:path*",
    "/admin/:path*",
  ],
};
