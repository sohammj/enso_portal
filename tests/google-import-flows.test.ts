import { describe, expect, it, vi } from "vitest";
import { Client, Intake, Submission } from "../lib/domain";
import {
  discoverIntakeMapping,
  formsSyncCursor,
  mapIntakes,
  readIntakes,
  reconcileCalendar,
} from "../lib/google";
import { mergeIntakeSubmissions } from "../lib/intake";
import {
  detectImportMapping,
  parseExportTimestamp,
  previewImport,
} from "../lib/import";
import { sampleIntake, seed } from "../lib/seed";
import { validateTransition } from "../lib/repository";

const now = "2026-12-07T05:00:00.000Z";
const id = () => crypto.randomUUID();
const state = () => ({ ...seed(), submissions: [] as Submission[] });
const makeSubmission = (
  mapped: Partial<Intake> = sampleIntake,
): Submission => ({
  id: id(),
  externalId: `import:${id()}`,
  source: "intake",
  raw: { ...mapped },
  mapped,
  clientId: null,
  status: "review",
  receivedAt: now,
  responseTime: now,
});
const mapping = Object.fromEntries(
  Object.keys(sampleIntake).map((field) => [field, field]),
) as Record<string, keyof Intake>;
const response = {
  responseId: "fictional-forms-response",
  createTime: "2026-12-07T05:00:00.123Z",
  answers: Object.fromEntries(
    Object.entries(sampleIntake).map(([field, value]) => [
      field,
      {
        textAnswers: {
          answers: (Array.isArray(value) ? value : [value]).map((answer) => ({
            value: String(answer),
          })),
        },
      },
    ]),
  ),
};

describe("automatic intake identity", () => {
  it("links an existing client by both contact fields and creates a new unambiguous client once", () => {
    const original = state();
    const existing = makeSubmission({
      ...sampleIntake,
      email: " MIRA@EXAMPLE.TEST ",
      mobile: "9000000001",
    });
    const fresh = makeSubmission({
      ...sampleIntake,
      name: "Fictional Intake",
      email: "new@example.test",
      mobile: "9000000432",
    });
    const first = mergeIntakeSubmissions(original, [existing, fresh], id, now);
    expect(first.submissions.map((s) => s.status)).toEqual([
      "matched",
      "matched",
    ]);
    expect(first.submissions[0].clientId).toBe(original.clients[0].id);
    expect(first.submissions[1].clientId).toBe(first.clients.at(-1)?.id);
    expect(first.clients.at(-1)).toMatchObject({
      status: "active",
      email: "new@example.test",
    });
    expect(mergeIntakeSubmissions(first, [existing, fresh], id, now)).toEqual(
      first,
    );
    expect(() => validateTransition(original, first, "sync")).not.toThrow();
  });
  it("queues archived, conflicting and incomplete identities without copying an old client's data", () => {
    const original = state();
    original.clients[0] = { ...original.clients[0], status: "archived" };
    const archived = makeSubmission(sampleIntake);
    const conflicting = makeSubmission({
      ...sampleIntake,
      email: original.clients[1].email,
    });
    const incomplete = makeSubmission({
      name: "Fictional Missing",
      email: "missing@example.test",
    });
    const result = mergeIntakeSubmissions(
      original,
      [archived, conflicting, incomplete],
      id,
      now,
    );
    expect(result.clients).toEqual(original.clients);
    expect(result.submissions.map((s) => s.clientId)).toEqual([
      null,
      null,
      null,
    ]);
    expect(result.submissions.map((s) => s.error)).toEqual([
      "ARCHIVED_CLIENT_MATCH",
      "CLIENT_IDENTITY_REVIEW",
      "INTAKE_VALIDATION_REQUIRED",
    ]);
  });
  it("deduplicates a Google export and its live response, retaining distinct response revisions", () => {
    const original = state();
    const uploaded = makeSubmission({ ...sampleIntake, mobile: "9000000001" });
    const live = mapIntakes([], "form", [response], mapping)[0];
    const edited = mapIntakes(
      [],
      "form",
      [{ ...response, lastSubmittedTime: "2026-12-07T05:00:00.124Z" }],
      mapping,
    )[0];
    const backfilled = mergeIntakeSubmissions(
      original,
      [uploaded, live, edited],
      id,
      now,
    );
    expect(backfilled.submissions.map((s) => s.externalId)).toEqual([
      uploaded.externalId,
      edited.externalId,
    ]);
    const opposite = mergeIntakeSubmissions(
      original,
      [live, uploaded],
      id,
      now,
    );
    expect(opposite.submissions.map((s) => s.externalId)).toEqual([
      live.externalId,
    ]);
  });
  it("permits explicit historical partial linking to an existing matching client", () => {
    const original = state();
    const { name, age, email, mobile } = sampleIntake;
    const partial = makeSubmission({ name, age, email, mobile });
    original.submissions = [partial];
    const linked = {
      ...partial,
      status: "matched" as const,
      partialIntakeReviewed: true as const,
      clientId: original.clients[0].id,
    };
    const next = { ...original, submissions: [linked] };
    expect(() => validateTransition(original, next)).not.toThrow();
    expect(() =>
      validateTransition(original, {
        ...next,
        submissions: [{ ...linked, clientId: original.clients[1].id }],
      }),
    ).toThrow("matching contact");
    expect(() =>
      validateTransition({ ...original, submissions: [] }, next),
    ).toThrow("Historical partial");
  });
});

describe("Google Forms import and incremental sync", () => {
  const titles = [
    "Name *",
    "Age*",
    "Gender -",
    "Email Id - *",
    "Mobile Number*",
    "Emergency contact details ( name and number )",
    "How did you find about me ?",
    "What do you hope to accomplish through counselling?Do you have any goal in your mind.",
    "Are you taking any psychiatric medication ?       If yes please specify.",
    "What is your current level of stress (overall)?",
    "What are important changes you would like to make in your life ?",
    "What areas of your life you are currently struggling with ?",
    "How will you know that you have made these changes?",
    "Have you done anything so far to solve the problem or reach the goal or outcome ? what has worked or what has not worked ?",
    "On the scale of 1 to 10 how committed are you to get the results and changes you desire ?",
    "I am aware that healing is ongoing process and requires long time and commitment",
    "For online sessions all the payments will be done in advance. Only once payment is done then slots will be booked and confirmed . Therapist will not be responsible if payment is not done on time and slot is given to other person.",
    "Counsellor reserves a right to charge 50% of the session fee in case of last minute cancelation.",
  ];
  const fields = [
    "name",
    "age",
    "gender",
    "email",
    "mobile",
    "emergencyContact",
    "referralSource",
    "goals",
    "medication",
    "stress",
    "desiredChanges",
    "struggles",
    "successCriteria",
    "priorAttempts",
    "commitment",
    "healingAgreement",
    "advanceAgreement",
    "cancellationAgreement",
  ] as const;
  it("suggests mappings for the current blank form and its downloaded headings", async () => {
    const row = Object.fromEntries(
      titles.map((title, index) => [
        title,
        fields[index] === "struggles"
          ? sampleIntake.struggles.join("; ")
          : sampleIntake[fields[index]],
      ]),
    );
    row.Timestamp = "2026/12/07 10:30:00 AM GMT+05:30";
    const detected = detectImportMapping([row]);
    expect(titles.map((title) => detected[title])).toEqual(fields);
    const [preview] = previewImport([row], detected, seed().clients);
    expect(preview.receivedAt).toBe(now);
    expect(preview.warnings).toEqual([]);
    expect(preview.raw).toEqual(row);
    const fake = vi.fn().mockResolvedValue(
      Response.json({
        items: titles.map((title, index) => ({
          title,
          questionItem: { question: { questionId: `q${index}` } },
        })),
      }),
    );
    const live = await discoverIntakeMapping(
      "dummy",
      "fictional-form",
      {},
      fake,
    );
    expect(titles.map((_, index) => live[`q${index}`])).toEqual(fields);
    const requested = new URL(fake.mock.calls[0][0]);
    expect(requested.pathname).toBe("/v1/forms/fictional-form");
    expect(requested.searchParams.get("fields")).toBe(
      "items(title,questionItem(question(questionId)))",
    );
  });
  it("does not guess date order or silently roll invalid dates forward", () => {
    expect(parseExportTimestamp("12/07/2026 10:30:00 AM")).toBeNull();
    expect(parseExportTimestamp("12/07/2026 10:30:00 AM", "MDY")).toBe(now);
    expect(parseExportTimestamp("2026-12-07T05:00:00.000Z")).toBe(now);
    expect(parseExportTimestamp("2026-12-07T10:30:00")).toBe(now);
    expect(parseExportTimestamp("2026/02/31 10:30:00")).toBeNull();
  });
  it("saves incomplete historical rows for review, keeping bad values only in the original", () => {
    const header = {
      Name: "Fictional Review",
      Age: "invalid",
      Email: "fictional@example.test",
    };
    const [preview] = previewImport(
      [header],
      detectImportMapping([header]),
      [],
    );
    expect(preview.errors).toEqual([]);
    expect(preview.warnings.some((w) => w.startsWith("age:"))).toBe(true);
    expect(preview.mapped.age).toBeUndefined();
    expect(preview.raw.Age).toBe("invalid");
  });
  it("reads all incremental pages with one timestamp filter and advances on revisions", async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ responses: [response], nextPageToken: "p2" }),
      )
      .mockResolvedValueOnce(
        Response.json({
          responses: [
            { ...response, lastSubmittedTime: "2026-12-08T05:00:00.000Z" },
          ],
        }),
      );
    const results = await readIntakes("dummy", "fictional-form", fake, now);
    expect(
      fake.mock.calls.map((call) =>
        new URL(call[0]).searchParams.get("filter"),
      ),
    ).toEqual([`timestamp >= ${now}`, `timestamp >= ${now}`]);
    expect(formsSyncCursor(results, now)).toBe("2026-12-08T05:00:00.000Z");
  });
});

describe("final Calendar bookings", () => {
  const incoming = {
    id: "fixture-new",
    start: { dateTime: "2026-12-08T16:00:00+05:30" },
    end: { dateTime: "2026-12-08T17:00:00+05:30" },
    attendees: [{ email: "recent@example.test" }],
  };
  it("confirms bookings immediately, re-links an intake later and retains local cancellation", () => {
    const initial = state();
    const { state: first } = reconcileCalendar(initial, "calendar-fixture", [
      incoming,
    ]);
    const recent = {
      ...initial.clients[0],
      id: id(),
      code: "ENSO-1000",
      email: "recent@example.test",
      mobile: "9000000692",
    } satisfies Client;
    const synced = reconcileCalendar(
      { ...first, clients: [...first.clients, recent] },
      "calendar-fixture",
      [],
    ).state;
    const appointment = synced.appointments.at(-1)!;
    expect(appointment).toMatchObject({
      status: "confirmed",
      clientId: recent.id,
    });
    const cancelled = {
      ...appointment,
      status: "cancelled" as const,
      localCancellation: true as const,
    };
    const local = {
      ...synced,
      appointments: synced.appointments.map((a) =>
        a.id === cancelled.id ? cancelled : a,
      ),
    };
    expect(() => validateTransition(synced, local)).not.toThrow();
    expect(
      reconcileCalendar(local, "calendar-fixture", [
        incoming,
      ]).state.appointments.at(-1),
    ).toMatchObject(cancelled);
    const gone = reconcileCalendar(local, "calendar-fixture", [
      { id: incoming.id, status: "cancelled" },
    ]).state.appointments.at(-1)!;
    expect(gone.status).toBe("cancelled");
    expect(gone.localCancellation).toBeUndefined();
  });
  it("retains real overlapping bookings and preserves an owner for previously documented sessions", () => {
    const initial = state();
    const known = {
      ...incoming,
      attendees: [{ email: initial.clients[0].email }],
    };
    const first = reconcileCalendar(initial, "calendar-fixture", [known]).state;
    const prior = first.appointments.at(-1)!;
    const changed = {
      ...known,
      attendees: [{ email: initial.clients[1].email }],
    };
    const overlap = { ...changed, id: "second-booking" };
    const combined = reconcileCalendar(
      first,
      "calendar-fixture",
      [changed, overlap],
      false,
      new Set([prior.id]),
    );
    expect(
      combined.state.appointments.find((a) => a.id === prior.id),
    ).toMatchObject({ clientId: initial.clients[0].id, identityReview: true });
    expect(combined.state.appointments.at(-1)).toMatchObject({
      status: "confirmed",
      clientId: initial.clients[1].id,
    });
    expect(combined.issues.map((issue) => issue.code)).toContain(
      "OVERLAP_REVIEW",
    );
    expect(() =>
      validateTransition(first, combined.state, "sync"),
    ).not.toThrow();
  });
});
