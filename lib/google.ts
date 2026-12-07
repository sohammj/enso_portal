import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
const hashEmail = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
import {
  Appointment,
  Client,
  Intake,
  PortalState,
  Submission,
  intakeSchema,
  intakeFields,
  matches,
} from "./domain";
import { validatedPartialIntake } from "./intake";
import { detectIntakeField } from "./intake-headings";
export type Fetcher = typeof fetch;
export type CalendarEvent = {
  id: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { email?: string; self?: boolean; organizer?: boolean }[];
  summary?: string;
};
const eventSchema = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  start: z
    .object({ dateTime: z.string().optional(), date: z.string().optional() })
    .optional(),
  end: z
    .object({ dateTime: z.string().optional(), date: z.string().optional() })
    .optional(),
  attendees: z
    .array(
      z.object({
        email: z.string().optional(),
        self: z.boolean().optional(),
        organizer: z.boolean().optional(),
      }),
    )
    .optional(),
  summary: z.string().optional(),
});
export async function googleToken(fetcher: Fetcher = fetch) {
  for (const n of [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
  ])
    if (!process.env[n]) throw Error("Google is not configured");
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("GOOGLE_AUTH_FAILED");
  const body = await response.json();
  if (typeof body.access_token !== "string") throw Error("GOOGLE_AUTH_FAILED");
  return body.access_token as string;
}
export async function readCalendar(
  token: string,
  calendarId: string,
  cursor?: string,
  fetcher: Fetcher = fetch,
): Promise<{ events: CalendarEvent[]; cursor: string; full: boolean }> {
  let page: string | undefined;
  const events: CalendarEvent[] = [];
  let nextCursor = "";
  let pages = 0;
  do {
    if (++pages > 100) throw Error("GOOGLE_PAGE_LIMIT");
    const params = new URLSearchParams({
      maxResults: "250",
      singleEvents: "true",
      showDeleted: "true",
    });
    if (cursor) params.set("syncToken", cursor);
    if (page) params.set("pageToken", page);
    const response = await fetcher(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    if (response.status === 410 && cursor)
      return readCalendar(token, calendarId, undefined, fetcher);
    if (!response.ok) throw Error("GOOGLE_CALENDAR_READ_FAILED");
    const body = await response.json();
    events.push(...z.array(eventSchema).parse(body.items || []));
    page = body.nextPageToken;
    nextCursor = body.nextSyncToken || nextCursor;
  } while (page);
  if (!nextCursor) throw Error("GOOGLE_CURSOR_MISSING");
  return { events, cursor: nextCursor, full: !cursor };
}
export type SyncIssue = {
  externalId: string;
  code:
    | "ALL_DAY_SKIPPED"
    | "DURATION_INVALID"
    | "UNMATCHED_CLIENT"
    | "AMBIGUOUS_CLIENT"
    | "OVERLAP_REVIEW"
    | "CALENDAR_IDENTITY_CHANGED";
};
export function reconcileCalendar(
  state: PortalState,
  calendarId: string,
  events: CalendarEvent[],
  full = false,
  protectedAppointments: ReadonlySet<string> = new Set(),
) {
  const appointments = [...state.appointments];
  const issues: SyncIssue[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    const externalId = `${calendarId}/${event.id}`;
    seen.add(externalId);
    const index = appointments.findIndex(
      (a) => a.source === "calendar" && a.externalId === externalId,
    );
    const old = appointments[index];
    if (event.status === "cancelled") {
      if (old)
        appointments[index] = {
          ...old,
          status: "cancelled",
          localCancellation: undefined,
        };
      continue;
    }
    if (!event.start?.dateTime || !event.end?.dateTime) {
      issues.push({ externalId, code: "ALL_DAY_SKIPPED" });
      continue;
    }
    const start = new Date(event.start.dateTime),
      end = new Date(event.end.dateTime);
    if (
      !Number.isFinite(start.getTime()) ||
      end.getTime() - start.getTime() !== 3600000
    ) {
      issues.push({ externalId, code: "DURATION_INVALID" });
      continue;
    }
    const candidates = new Map<string, Client>();
    for (const attendee of event.attendees || []) {
      if (!attendee.self && !attendee.organizer && attendee.email)
        for (const match of matches(state.clients, { email: attendee.email })) {
          if (match.status !== "archived") candidates.set(match.id, match);
        }
    }
    const attendeeEmails = [
      ...new Set(
        (event.attendees || [])
          .filter((a) => !a.self && !a.organizer && a.email)
          .map((a) => a.email!.trim().toLowerCase()),
      ),
    ];
    const attendeeEmailHash =
      attendeeEmails.length === 1 ? hashEmail(attendeeEmails[0]) : undefined;
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify(
          (event.attendees || [])
            .filter((a) => !a.self && !a.organizer)
            .map((a) => (a.email || "").toLowerCase())
            .sort(),
        ),
      )
      .digest("hex");
    const keepOverride =
      old?.manualMatch && old.identityFingerprint === fingerprint;
    const matchedClient = keepOverride
      ? old.clientId
      : candidates.size === 1
        ? [...candidates.keys()][0]
        : null;
    const lockedClient =
      old?.clientId &&
      protectedAppointments.has(old.id) &&
      old.clientId !== matchedClient;
    const clientId = lockedClient ? old.clientId : matchedClient;
    if (lockedClient)
      issues.push({ externalId, code: "CALENDAR_IDENTITY_CHANGED" });
    if (!clientId)
      issues.push({
        externalId,
        code: candidates.size > 1 ? "AMBIGUOUS_CLIENT" : "UNMATCHED_CLIENT",
      });
    const next: Appointment = {
      id: old?.id || randomUUID(),
      clientId,
      identityFingerprint: fingerprint,
      attendeeEmailHash,
      manualMatch: !!keepOverride,
      identityReview: lockedClient ? true : undefined,
      localCancellation: old?.localCancellation,
      start: start.toISOString(),
      end: end.toISOString(),
      status: old?.localCancellation
        ? "cancelled"
        : old?.status === "completed"
          ? "completed"
          : "confirmed",
      source: "calendar",
      externalId,
      title: "Individual therapy",
    };
    if (index < 0) appointments.push(next);
    else appointments[index] = next;
  }
  if (full) {
    for (let i = 0; i < appointments.length; i++) {
      const a = appointments[i];
      if (
        a.source === "calendar" &&
        a.externalId?.startsWith(`${calendarId}/`) &&
        !seen.has(a.externalId)
      )
        appointments[i] = {
          ...a,
          status: "cancelled",
          localCancellation: undefined,
        };
    }
  }
  // A later intake may create the client after the booking first synced. Match the
  // saved single-attendee fingerprint even when Google has no new event changes.
  for (let index = 0; index < appointments.length; index++) {
    const appointment = appointments[index];
    if (
      appointment.source !== "calendar" ||
      !appointment.externalId?.startsWith(`${calendarId}/`) ||
      appointment.clientId ||
      !appointment.attendeeEmailHash
    )
      continue;
    const eligible = state.clients.filter(
      (c) =>
        c.status !== "archived" &&
        hashEmail(c.email) === appointment.attendeeEmailHash,
    );
    if (eligible.length === 1)
      appointments[index] = { ...appointment, clientId: eligible[0].id };
  }
  // A booked Google appointment is final. Report conflicts without dropping the appointment.
  for (const a of appointments) {
    if (a.status === "cancelled") continue;
    if (
      appointments.some(
        (b) =>
          b.id !== a.id &&
          b.status !== "cancelled" &&
          Date.parse(a.start) < Date.parse(b.end) &&
          Date.parse(a.end) > Date.parse(b.start),
      )
    ) {
      issues.push({ externalId: a.externalId || a.id, code: "OVERLAP_REVIEW" });
    }
  }
  return { state: { ...state, appointments }, issues };
}
export type FormResponse = {
  responseId: string;
  createTime: string;
  lastSubmittedTime?: string;
  respondentEmail?: string;
  answers?: Record<string, { textAnswers?: { answers: { value: string }[] } }>;
};
export async function readIntakes(
  token: string,
  formId: string,
  fetcher: Fetcher = fetch,
  since?: string,
) {
  const result: FormResponse[] = [];
  let page: string | undefined;
  let pages = 0;
  do {
    if (++pages > 100) throw Error("GOOGLE_PAGE_LIMIT");
    const params = new URLSearchParams({ pageSize: "500" });
    if (since) params.set("filter", `timestamp >= ${since}`);
    if (page) params.set("pageToken", page);
    const response = await fetcher(
      `https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}/responses?${params}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!response.ok) throw Error("GOOGLE_FORMS_READ_FAILED");
    const body = await response.json();
    for (const r of body.responses || []) {
      if (
        typeof r.responseId !== "string" ||
        typeof r.createTime !== "string" ||
        !Number.isFinite(Date.parse(r.createTime)) ||
        (r.lastSubmittedTime &&
          !Number.isFinite(Date.parse(r.lastSubmittedTime)))
      )
        throw Error("GOOGLE_FORM_INVALID");
      result.push(r);
    }
    page = body.nextPageToken;
  } while (page);
  return result;
}
export function mapIntakes(
  existing: Submission[],
  formId: string,
  responses: FormResponse[],
  mapping: Record<string, keyof Intake>,
) {
  const submissions = [...existing];
  const identities = new Set(existing.map((r) => r.externalId));
  for (const response of responses) {
    const externalId = `${formId}/${response.responseId}/${response.lastSubmittedTime || response.createTime}`;
    if (identities.has(externalId)) continue;
    identities.add(externalId);
    const mapped: Record<string, unknown> = {};
    for (const [questionId, field] of Object.entries(mapping)) {
      const answers =
        response.answers?.[questionId]?.textAnswers?.answers?.map(
          (a) => a.value,
        ) || [];
      mapped[field] = field === "struggles" ? answers : answers.join("; ");
    }
    if (!mapped.email && response.respondentEmail)
      mapped.email = response.respondentEmail;
    const parsed = intakeSchema.safeParse(mapped);
    submissions.push({
      id: randomUUID(),
      externalId,
      raw: response as unknown as Record<string, unknown>,
      mapped: parsed.success ? parsed.data : validatedPartialIntake(mapped),
      mapping: { ...mapping },
      responseTime: new Date(
        response.lastSubmittedTime || response.createTime,
      ).toISOString(),
      clientId: null,
      status: "review",
      source: "intake",
      receivedAt: new Date(response.createTime).toISOString(),
      error: parsed.success ? undefined : "INTAKE_VALIDATION_REQUIRED",
    });
  }
  return submissions;
}
export function importIdentity(raw: Record<string, unknown>) {
  return `import:${createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(raw).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .digest("hex")}`;
}

export function formsSyncCursor(responses: FormResponse[], previous?: string) {
  const latest = responses.reduce(
    (date, r) =>
      Math.max(date, Date.parse(r.lastSubmittedTime ?? r.createTime)),
    previous ? Date.parse(previous) : 0,
  );
  return latest > 0 ? new Date(latest).toISOString() : null;
}

export async function discoverIntakeMapping(
  token: string,
  formId: string,
  configured: Record<string, keyof Intake>,
  fetcher: Fetcher = fetch,
) {
  const remaining = new Set(
    intakeFields.filter((field) => !Object.values(configured).includes(field)),
  );
  if (!remaining.size) return configured;
  const url = new URL(
    `https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}`,
  );
  url.searchParams.set(
    "fields",
    "items(title,questionItem(question(questionId)))",
  );
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    if (response.status === 403 && Object.keys(configured).length)
      return configured;
    throw Error("GOOGLE_FORM_MAPPING_UNAVAILABLE");
  }
  const data = z
    .object({
      items: z
        .array(
          z.object({
            title: z.string().optional(),
            questionItem: z
              .object({
                question: z
                  .object({ questionId: z.string().optional() })
                  .optional(),
              })
              .optional(),
          }),
        )
        .optional(),
    })
    .parse(await response.json());
  const candidates = (data.items || []).flatMap((item) => {
    const id = item.questionItem?.question?.questionId;
    const field = item.title && detectIntakeField(item.title);
    return id && field && remaining.has(field) && !Object.hasOwn(configured, id)
      ? [{ id, field }]
      : [];
  });
  const suggested = Object.fromEntries(
    candidates
      .filter(
        (c) =>
          candidates.filter((other) => other.field === c.field).length === 1,
      )
      .map((c) => [c.id, c.field]),
  );
  return { ...suggested, ...configured };
}
