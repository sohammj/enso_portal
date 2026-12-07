import { readJson } from "@/lib/request";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import {
  supabase,
  sameOrigin,
  rateLimit,
  touchSession,
  safeError,
  authorize,
} from "@/lib/server";
export async function POST(request: Request) {
  try {
    await sameOrigin();
    if (Number(request.headers.get("content-length") || 0) > 10000)
      throw Error("Too large");
    const body = (await readJson(request, 10000)) as Record<string, unknown>;
    const h = await headers();
    const address = process.env.VERCEL
      ? h.get("x-vercel-forwarded-for") || "unknown"
      : "local";
    await rateLimit(`auth:${address}`, 10, 900);
    const db = await supabase();
    if (body.action === "logout") {
      const { data: session } = await db.auth.getSession();
      if (session.session) {
        const sessionId = JSON.parse(
          Buffer.from(
            session.session.access_token.split(".")[1],
            "base64url",
          ).toString(),
        ).session_id;
        await db
          .from("app_sessions")
          .update({ revoked_at: new Date().toISOString() })
          .eq("session_id", sessionId);
      }
      await db.auth.signOut({ scope: "local" });
      (await cookies()).delete("enso_activity");
      return Response.json({ ok: true });
    }
    if (body.action === "login") {
      const credentials = z
        .object({
          email: z.email().max(254),
          password: z.string().min(1).max(256),
        })
        .parse(body);
      await rateLimit(
        `login-account:${credentials.email.trim().toLowerCase()}`,
        8,
        900,
      );
      const { data, error } = await db.auth.signInWithPassword(credentials);
      if (error || data.user?.id !== process.env.THERAPIST_USER_ID) {
        await db.auth.signOut();
        throw Error("Unauthorized");
      }
      const { data: factors, error: factorError } =
        await db.auth.mfa.listFactors();
      if (factorError) throw factorError;
      const factor = factors?.totp.find((f) => f.status === "verified");
      if (factor)
        return Response.json({ step: "challenge", factorId: factor.id });
      for (const factor of factors?.all || []) {
        if (factor.factor_type === "totp" && factor.status === "unverified") {
          const removed = await db.auth.mfa.unenroll({ factorId: factor.id });
          if (removed.error) throw removed.error;
        }
      }
      const enrollment = await db.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Enso therapist",
      });
      if (enrollment.error) throw enrollment.error;
      return Response.json({
        step: "enroll",
        factorId: enrollment.data.id,
        qr: enrollment.data.totp.qr_code,
      });
    }
    if (body.action === "verify") {
      const values = z
        .object({ factorId: z.uuid(), code: z.string().regex(/^\d{6}$/) })
        .parse(body);
      const {
        data: { user },
      } = await db.auth.getUser();
      if (!user || user.id !== process.env.THERAPIST_USER_ID)
        throw Error("Unauthorized");
      const { error } = await db.auth.mfa.challengeAndVerify(values);
      if (error) throw error;
      const { data: verifiedSession } = await db.auth.getSession();
      const sessionId = JSON.parse(
        Buffer.from(
          verifiedSession.session!.access_token.split(".")[1],
          "base64url",
        ).toString(),
      ).session_id;
      const registered = await db
        .from("app_sessions")
        .insert({ session_id: sessionId, user_id: user.id });
      if (registered.error) {
        if (registered.error.code !== "23505") throw registered.error;
        const active = await db.rpc("authorize_session", {
          session_uuid: sessionId,
        });
        if (active.error || !active.data) throw Error("Session expired");
      }
      await db.rpc("record_access", {
        access_action: "login_verified",
        entity: user.id,
      });
      await touchSession(user.id);
      return Response.json({ ok: true });
    }
    if (body.action === "password") {
      const { db } = await authorize();
      const password = z.string().min(14).max(128).parse(body.password);
      const { error } = await db.auth.updateUser({ password });
      if (error) throw error;
      const revoked = await db
        .from("app_sessions")
        .update({ revoked_at: new Date().toISOString() })
        .is("revoked_at", null);
      if (revoked.error) throw revoked.error;
      const signedOut = await db.auth.signOut({ scope: "global" });
      if (signedOut.error) throw signedOut.error;
      (await cookies()).delete("enso_activity");
      return Response.json({ ok: true });
    }
    if (body.action === "revoke") {
      const { db } = await authorize();
      const { error } = await db
        .from("app_sessions")
        .update({ revoked_at: new Date().toISOString() })
        .is("revoked_at", null);
      await db.auth.signOut({ scope: "global" });
      if (error) throw error;
      (await cookies()).delete("enso_activity");
      return Response.json({ ok: true });
    }
    throw Error("Unknown action");
  } catch {
    return safeError();
  }
}
