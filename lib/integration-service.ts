import { randomUUID } from "node:crypto";
import { SupabaseClient } from "@supabase/supabase-js";
import { loadWorkspace, saveWorkspace } from "./repository";
import {
  googleToken,
  readCalendar,
  reconcileCalendar,
  readIntakes,
  mapIntakes,
  formsSyncCursor,
  discoverIntakeMapping,
} from "./google";
import { intakeFields, Intake } from "./domain";
import { mergeIntakeSubmissions } from "./intake";

export type GoogleSource = "calendar" | "intake";
const sources: GoogleSource[] = ["calendar", "intake"];
const providerId = (source: GoogleSource) =>
  source === "calendar"
    ? process.env.GOOGLE_CALENDAR_ID
    : process.env.GOOGLE_INTAKE_FORM_ID;
export const googleSourceConfigured = (source: GoogleSource) =>
  Boolean(
    providerId(source) &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN,
  );

export async function syncStatus(db: SupabaseClient) {
  const { data, error } = await db
    .from("integration_state")
    .select("source,last_success_at,last_error_code,external_source_id");
  if (error) throw error;
  const read = (source: GoogleSource) => {
    const row = data.find(
      (record) =>
        record.source === source &&
        record.external_source_id === providerId(source),
    );
    return {
      configured: googleSourceConfigured(source),
      lastSuccessAt: row?.last_success_at ?? null,
      lastErrorCode: row?.last_error_code ?? null,
    };
  };
  return {
    sources: { calendar: read("calendar"), intake: read("intake") },
    automatic: Boolean(
      process.env.CRON_SECRET &&
      process.env.INTEGRATION_SERVICE_ROLE_KEY &&
      sources.some(googleSourceConfigured),
    ),
  };
}

export async function runSync(
  db: SupabaseClient,
  source: GoogleSource,
  background = false,
) {
  const id = providerId(source);
  if (!id || !googleSourceConfigured(source))
    throw Error("GOOGLE_NOT_CONFIGURED");
  const lease = await db.rpc("acquire_sync_lease", { sync_source: source });
  if (lease.error || !lease.data) throw Error("SYNC_BUSY");
  let previous: string | null = null;
  try {
    const { data: integration, error } = await db
      .from("integration_state")
      .select("cursor,external_source_id")
      .eq("source", source)
      .single();
    if (error) throw error;
    previous =
      integration.external_source_id === id
        ? (integration.cursor as string | null)
        : null;
    const token = await googleToken();
    const before = await loadWorkspace(db, background);
    let after = before.state;
    let cursor: string | null = null;
    let warning: string | null = null;
    if (source === "calendar") {
      const result = await readCalendar(token, id, previous ?? undefined);
      const locked = await db.rpc("calendar_appointments_with_records");
      if (locked.error) throw locked.error;
      const reconciled = reconcileCalendar(
        before.state,
        id,
        result.events,
        result.full,
        new Set(locked.data as string[]),
      );
      for (const issue of [
        "CALENDAR_IDENTITY_CHANGED",
        "OVERLAP_REVIEW",
        "DURATION_INVALID",
      ] as const) {
        if (reconciled.issues.some((record) => record.code === issue)) {
          warning = issue;
          break;
        }
      }
      after = reconciled.state;
      cursor = result.cursor;
    } else {
      const settings = await db
        .from("practice_settings")
        .select("settings")
        .eq("id", true)
        .single();
      if (settings.error) throw settings.error;
      const mapping = (settings.data.settings.intakeMapping ?? {}) as Record<
        string,
        keyof Intake
      >;
      const configured = Object.values(mapping);
      if (
        configured.some((value) => !intakeFields.includes(value)) ||
        new Set(configured).size !== configured.length
      )
        throw Error("GOOGLE_FORM_MAPPING_INVALID");
      const detected = await discoverIntakeMapping(token, id, mapping);
      if (!Object.keys(detected).length)
        throw Error("GOOGLE_FORM_MAPPING_INVALID");
      // Re-read a bounded overlap to catch delayed responses, retaining each provider response version.
      const since = previous
        ? new Date(Date.parse(previous) - 24 * 60 * 60 * 1000).toISOString()
        : undefined;
      const responses = await readIntakes(token, id, fetch, since);
      const incoming = mapIntakes([], id, responses, detected);
      after = mergeIntakeSubmissions(before.state, incoming, randomUUID);
      cursor = formsSyncCursor(responses, previous ?? undefined);
      if (
        after.submissions.some(
          (submission) =>
            submission.status === "review" &&
            submission.externalId.startsWith(`${id}/`),
        )
      )
        warning = "INTAKE_REVIEW_NEEDED";
    }
    const result = await saveWorkspace(
      db,
      before.state,
      after,
      before.revision,
      "sync",
      background,
    );
    const updated = await db
      .from("integration_state")
      .update({
        cursor,
        external_source_id: id,
        last_success_at: new Date().toISOString(),
        last_error_code: warning,
        lease_until: null,
      })
      .eq("source", source);
    if (updated.error) throw updated.error;
    return { ...result, syncWarning: warning };
  } catch (error) {
    const allowed = [
      "GOOGLE_AUTH_FAILED",
      "GOOGLE_CALENDAR_READ_FAILED",
      "GOOGLE_FORMS_READ_FAILED",
      "GOOGLE_FORM_MAPPING_UNAVAILABLE",
      "GOOGLE_FORM_MAPPING_INVALID",
      "GOOGLE_PAGE_LIMIT",
      "GOOGLE_CURSOR_MISSING",
    ];
    const code =
      error instanceof Error && allowed.includes(error.message)
        ? error.message
        : "SYNC_REQUIRES_REVIEW";
    await db
      .from("integration_state")
      .update({
        last_error_code: code,
        external_source_id: id,
        cursor: previous,
        lease_until: null,
      })
      .eq("source", source);
    throw Error(code);
  }
}
