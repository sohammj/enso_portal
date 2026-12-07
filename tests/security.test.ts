import { beforeEach, describe, it, expect, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  origin: "https://portal.example.test",
  db: {
    auth: {
      getUser: vi.fn(),
      mfa: { getAuthenticatorAssuranceLevel: vi.fn() },
      getSession: vi.fn(),
    },
    rpc: vi.fn(),
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (key: string) =>
      mocks.jar.has(key) ? { value: mocks.jar.get(key) } : undefined,
    getAll: () => [],
    set: (key: string, value: string) => mocks.jar.set(key, value),
  }),
  headers: async () => new Headers({ origin: mocks.origin }),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => mocks.db }));
import {
  authorize,
  productionConfig,
  sameOrigin,
  touchSession,
  rateLimit,
} from "../lib/server";
const owner = "00000000-0000-4000-8000-000000000001";
beforeEach(() => {
  Object.assign(process.env, {
    APP_MODE: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.example.test",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fictional-publishable-key",
    THERAPIST_USER_ID: owner,
    CLINICAL_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
    APP_ORIGIN: "https://portal.example.test",
    UPSTASH_REDIS_REST_URL: "https://limiter.example.test",
    UPSTASH_REDIS_REST_TOKEN: "fictional-server-only-token",
    SESSION_SIGNING_SECRET:
      "fictional-session-signing-key-more-than-32-characters",
  });
  mocks.jar.clear();
  mocks.origin = process.env.APP_ORIGIN!;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ result: 1 })),
  );
  mocks.db.auth.getUser.mockResolvedValue({
    data: { user: { id: owner } },
    error: null,
  });
  mocks.db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: { currentLevel: "aal2" },
    error: null,
  });
  mocks.db.auth.getSession.mockResolvedValue({
    data: {
      session: {
        access_token: `fake.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000003" })).toString("base64url")}.fake`,
      },
    },
  });
  mocks.db.rpc.mockResolvedValue({ data: true, error: null });
});
describe("server authorization fails closed", () => {
  it("does not fall back to demo on missing production configuration", () => {
    delete process.env.CLINICAL_ENCRYPTION_KEY;
    expect(() => productionConfig()).toThrow("not configured");
    process.env.APP_MODE = "demo";
    expect(() => productionConfig()).toThrow();
  });
  it("denies a wrong therapist even with MFA", async () => {
    mocks.db.auth.getUser.mockResolvedValue({
      data: { user: { id: "other" } },
      error: null,
    });
    await expect(authorize()).rejects.toThrow("Unauthorized");
  });
  it("denies lower MFA assurance", async () => {
    mocks.db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1" },
      error: null,
    });
    await expect(authorize()).rejects.toThrow("MFA");
  });
  it("denies missing, tampered and expired activity cookies", async () => {
    await expect(authorize()).rejects.toThrow("expired");
    await touchSession(owner);
    mocks.jar.set(
      "enso_activity",
      mocks.jar
        .get("enso_activity")!
        .replace(owner, "00000000-0000-4000-8000-000000000002"),
    );
    await expect(authorize()).rejects.toThrow("expired");
    await touchSession(owner);
    const real = Date.now;
    vi.spyOn(Date, "now").mockReturnValue(real() + 901000);
    await expect(authorize()).rejects.toThrow("expired");
    vi.restoreAllMocks();
  });
  it("checks server-side session revocation after verifying identity", async () => {
    await touchSession(owner);
    mocks.db.rpc.mockResolvedValue({ data: false, error: null });
    await expect(authorize()).rejects.toThrow("revoked");
    expect(mocks.db.auth.getUser).toHaveBeenCalled();
  });
  it("permits only a verified therapist, AAL2 and active server session", async () => {
    await touchSession(owner);
    const result = await authorize();
    expect(result.user.id).toBe(owner);
    expect(mocks.db.rpc).toHaveBeenCalledWith(
      "authorize_session",
      expect.objectContaining({ session_uuid: expect.any(String) }),
    );
  });
  it("denies cross-origin mutations and fails closed if rate limiting is unavailable", async () => {
    mocks.origin = "https://attacker.example";
    await expect(sameOrigin()).rejects.toThrow("origin");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    await expect(rateLimit("fictional-ip", 10, 60)).rejects.toThrow(
      "unavailable",
    );
  });
  it("rejects exhausted distributed rate-limit counters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ result: 11 })),
    );
    await expect(rateLimit("fictional-ip", 10, 60)).rejects.toThrow("Too many");
  });
});
