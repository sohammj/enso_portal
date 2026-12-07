import { describe, it, expect, beforeEach } from "vitest";
import { seed, sampleIntake } from "../lib/seed";
import {
  appointmentSchema,
  conflict,
  matches,
  intakeSchema,
  safeCsv,
  upsertCalendar,
} from "../lib/domain";
import { previewImport } from "../lib/import";
import { seal, unseal } from "../lib/crypto";
import { validateTransition } from "../lib/repository";
describe("client identity and intake validation", () => {
  it("normalizes email and Indian phone prefixes without matching names", () => {
    const s = seed();
    expect(matches(s.clients, { email: " MIRA@EXAMPLE.TEST " })).toHaveLength(
      1,
    );
    expect(matches(s.clients, { mobile: "9000000001" })).toHaveLength(1);
    expect(matches(s.clients, { email: "other@example.test" })).toHaveLength(0);
  });
  it("validates the full intake, including ranges and three agreements", () => {
    expect(intakeSchema.safeParse(sampleIntake).success).toBe(true);
    for (const patch of [
      { stress: 6 },
      { stress: 0 },
      { commitment: 11 },
      { healingAgreement: "" },
      { advanceAgreement: "" },
      { cancellationAgreement: "" },
      { age: -1 },
      { email: "bad" },
    ])
      expect(
        intakeSchema.safeParse({ ...sampleIntake, ...patch }).success,
      ).toBe(false);
  });
  it("preserves raw rows, flags file duplicates and existing identities", () => {
    const row = {
      ...sampleIntake,
      struggles: sampleIntake.struggles.join(";"),
    };
    const map = Object.fromEntries(Object.keys(row).map((k) => [k, k]));
    const preview = previewImport([row, row], map, seed().clients);
    expect(preview[0].errors).toEqual([]);
    expect(preview[0].duplicateIds).toHaveLength(1);
    expect(preview[1].warnings.join()).toContain("Duplicate of row 2");
    expect(preview[1].errors).toEqual([]);
    expect(preview[0].raw).toEqual(row);
  });
});
describe("appointment boundaries", () => {
  it("requires exactly 60 minutes and allows adjacent slots", () => {
    const s = seed(),
      a = s.appointments[0];
    expect(appointmentSchema.safeParse({ ...a, end: a.start }).success).toBe(
      false,
    );
    expect(
      conflict(
        {
          ...a,
          id: crypto.randomUUID(),
          start: a.end,
          end: new Date(Date.parse(a.end) + 3600000).toISOString(),
        },
        [a],
      ),
    ).toBe(false);
    expect(conflict({ ...a, id: crypto.randomUUID() }, [a])).toBe(true);
    expect(
      conflict({ ...a, id: crypto.randomUUID(), status: "cancelled" }, [a]),
    ).toBe(false);
  });
  it("repeated calendar sync cannot duplicate an external event", () => {
    const s = seed(),
      a = s.appointments[1];
    const result = upsertCalendar(s.appointments, [
      { ...a, id: crypto.randomUUID() },
    ]);
    expect(result).toHaveLength(s.appointments.length);
    expect(result.find((x) => x.externalId === a.externalId)?.id).toBe(a.id);
  });
});
describe("clinical integrity", () => {
  it("authenticates encryption and binds ciphertext to its record", () => {
    process.env.CLINICAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
      "base64",
    );
    const ciphertext = seal({ body: "fictional note" }, "note:a:1");
    expect(unseal(ciphertext, "note:a:1")).toEqual({ body: "fictional note" });
    expect(() => unseal(ciphertext, "note:b:1")).toThrow();
    expect(() =>
      unseal(
        { ...ciphertext, tag: Buffer.alloc(16).toString("base64") },
        "note:a:1",
      ),
    ).toThrow();
  });
  it("blocks deleted records, altered versions and cross-client notes", () => {
    const s = seed();
    expect(() => validateTransition(s, { ...s, clients: [] })).toThrow();
    const altered = structuredClone(s);
    altered.notes[0].versions[0].body = "overwrite";
    expect(() => validateTransition(s, altered)).toThrow("history");
    const cross = structuredClone(s);
    cross.notes[0].appointmentId = s.appointments[1].id;
    expect(() => validateTransition(s, cross)).toThrow("another client");
  });
  it("permits append-only note versions", () => {
    const s = seed(),
      next = structuredClone(s);
    next.notes[0].versions.push({
      body: "Second fictional version",
      createdAt: new Date().toISOString(),
    });
    expect(() => validateTransition(s, next)).not.toThrow();
  });
  it("blocks user edits to calendar events", () => {
    const s = seed(),
      next = structuredClone(s);
    next.appointments[1].status = "cancelled";
    expect(() => validateTransition(s, next)).toThrow("read-only");
  });
  it("neutralizes spreadsheet formulas and escapes quotes", () => {
    expect(safeCsv([['=HYPERLINK("bad")', " +cmd", "line\nvalue"]])).toBe(
      '"\'=HYPERLINK(""bad"")","\' +cmd","line\nvalue"',
    );
  });
});
