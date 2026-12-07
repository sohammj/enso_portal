import { readJson } from "@/lib/request";
import { z } from "zod";
import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
import { intakeFields } from "@/lib/domain";
const settingsSchema = z.object({
  retentionDays: z.number().int().min(1).max(36500).nullable(),
  intakeMapping: z.record(
    z.string().min(1).max(100),
    z.enum(
      intakeFields as [
        (typeof intakeFields)[number],
        ...(typeof intakeFields)[number][],
      ],
    ),
  ),
  backupRestoreVerifiedAt: z.iso.datetime().nullable(),
  profileName: z.string().trim().min(2).max(100),
});
export async function GET(request: Request) {
  try {
    const { db, user } = await authorize();
    const page = Math.max(
      0,
      Math.min(
        10000,
        Number(new URL(request.url).searchParams.get("page")) || 0,
      ),
    );
    const results = await Promise.all([
      db
        .from("app_sessions")
        .select("session_id,created_at,last_seen_at,revoked_at")
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("integration_state")
        .select("source,last_success_at,last_error_code,lease_until"),
      db.from("practice_settings").select("settings").eq("id", true).single(),
      db
        .from("audit_log")
        .select("*")
        .order("at", { ascending: false })
        .range(page * 100, page * 100 + 99),
    ]);
    if (results.some((r) => r.error)) throw Error("Admin data unavailable");
    await touchSession(user.id);
    return Response.json({
      sessions: results[0].data,
      integrations: results[1].data,
      settings: (results[2].data as { settings: unknown }).settings,
      audit: results[3].data,
      page,
      configured: {
        calendar: !!process.env.GOOGLE_CALENDAR_ID,
        intake: !!process.env.GOOGLE_INTAKE_FORM_ID,
        google: !!process.env.GOOGLE_REFRESH_TOKEN,
        automaticSync:
          !!process.env.CRON_SECRET &&
          !!process.env.INTEGRATION_SERVICE_ROLE_KEY,
      },
    });
  } catch {
    return safeError();
  }
}
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    const body = (await readJson(request, 100000)) as Record<string, unknown>;
    if (body.action === "settings") {
      const settings = settingsSchema.parse(body.settings);
      const values = Object.values(settings.intakeMapping);
      if (new Set(values).size !== values.length)
        throw Error("Duplicate fields");
      const result = await db
        .from("practice_settings")
        .update({ settings })
        .eq("id", true);
      if (result.error) throw result.error;
    } else if (body.action === "revokeSession") {
      const id = z.uuid().parse(body.sessionId);
      const result = await db
        .from("app_sessions")
        .update({ revoked_at: new Date().toISOString() })
        .eq("session_id", id);
      if (result.error) throw result.error;
    } else throw Error("Invalid action");
    await touchSession(user.id);
    return Response.json({ ok: true });
  } catch {
    return safeError();
  }
}
