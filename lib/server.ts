import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
export function productionConfig() {
  const names = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "THERAPIST_USER_ID",
    "CLINICAL_ENCRYPTION_KEY",
    "APP_ORIGIN",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "SESSION_SIGNING_SECRET",
  ];
  if (
    process.env.APP_MODE !== "production" ||
    names.some((n) => !process.env[n])
  )
    throw Error("Production is not configured");
  if (!process.env.APP_ORIGIN?.startsWith("https://"))
    throw Error("HTTPS origin required");
  if (Buffer.from(process.env.CLINICAL_ENCRYPTION_KEY!, "base64").length !== 32)
    throw Error("Invalid encryption key");
  if (process.env.SESSION_SIGNING_SECRET!.length < 32)
    throw Error("Invalid session secret");
}
export async function supabase() {
  productionConfig();
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return jar.getAll();
        },
        setAll(values) {
          try {
            values.forEach(({ name, value, options }) =>
              jar.set(name, value, {
                ...options,
                httpOnly: true,
                secure: true,
                sameSite: "strict",
                path: "/",
              }),
            );
          } catch {
            /* Server Components cannot update cookies; API routes handle refresh. */
          }
        },
      },
    },
  );
}
export async function sameOrigin() {
  const h = await headers();
  if (h.get("origin") !== process.env.APP_ORIGIN)
    throw Error("Forbidden origin");
}
export async function rateLimit(subject: string, max: number, seconds: number) {
  productionConfig();
  const key = createHmac("sha256", process.env.SESSION_SIGNING_SECRET!)
    .update(subject)
    .digest("hex");
  const response = await fetch(process.env.UPSTASH_REDIS_REST_URL!, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([
      "EVAL",
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
      "1",
      `enso:${key}`,
      String(seconds),
    ]),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Rate limit unavailable");
  const result = await response.json();
  if (typeof result.result !== "number" || result.result > max)
    throw Error("Too many requests");
}
const signature = (v: string) =>
  createHmac("sha256", process.env.SESSION_SIGNING_SECRET!)
    .update(v)
    .digest("hex");
export async function touchSession(userId: string) {
  const value = `${userId}.${Date.now()}`;
  const jar = await cookies();
  jar.set("enso_activity", `${value}.${signature(value)}`, {
    secure: true,
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    maxAge: 900,
  });
}
export async function authorize() {
  const db = await supabase();
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  if (error || !user || user.id !== process.env.THERAPIST_USER_ID)
    throw Error("Unauthorized");
  const { data: level, error: aalError } =
    await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || level?.currentLevel !== "aal2") throw Error("MFA required");
  const value = (await cookies()).get("enso_activity")?.value;
  const parts = value?.split(".") || [];
  const plain = parts.slice(0, 2).join(".");
  const expected = signature(plain);
  if (
    parts.length !== 3 ||
    parts[0] !== user.id ||
    !/^[a-f0-9]{64}$/.test(parts[2]) ||
    !timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected)) ||
    Date.now() - Number(parts[1]) > 900000 ||
    Number(parts[1]) > Date.now()
  )
    throw Error("Session expired");
  await rateLimit(`api:${user.id}`, 120, 60);
  const { data: session } = await db.auth.getSession();
  const sessionId = JSON.parse(
    Buffer.from(
      session.session!.access_token.split(".")[1],
      "base64url",
    ).toString(),
  ).session_id;
  const active = await db.rpc("authorize_session", { session_uuid: sessionId });
  if (active.error || !active.data) throw Error("Session revoked or expired");
  return { db, user };
}
export const safeError = () =>
  Response.json(
    {
      error:
        "Request denied or could not be completed. Refresh your session and try again.",
    },
    { status: 403 },
  );
