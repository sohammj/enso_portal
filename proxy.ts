import { NextRequest, NextResponse } from "next/server";
import { canShowDemo } from "@/lib/app-mode";
export function proxy(request: NextRequest) {
  if (
    process.env.APP_MODE === "demo" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(request.nextUrl.hostname)
  )
    return new NextResponse("Local demo only", { status: 403 });
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const demoBlob = canShowDemo() ? " blob:" : "";
  const csp = `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'${dev ? " ws:" : ""}${demoBlob}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'${dev ? "" : "; upgrade-insecure-requests"}`;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
