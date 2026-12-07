import { it, expect } from "vitest";
import { seed } from "../lib/seed";
import { monthInIndia, practiceReport } from "../lib/reports";
import { applyPatch, workspacePatch } from "../lib/patch";
it("uses India dates at UTC day and month boundaries", () => {
  expect(monthInIndia("2026-11-30T20:00:00Z")).toBe("2026-12");
  const state = seed();
  state.appointments[0].start = "2026-11-30T20:00:00Z";
  state.appointments[0].end = "2026-11-30T21:00:00Z";
  const report = practiceReport(state, "2026-12-01", "2026-12-01");
  expect(report.sessions).toHaveLength(1);
  expect(report.monthly[0].month).toBe("2026-12");
});
it("rejects invalid or reversed date ranges", () => {
  expect(() => practiceReport(seed(), "2026-02-31", "2026-03-01")).toThrow();
  expect(() => practiceReport(seed(), "2026-12-20", "2026-12-01")).toThrow();
});
it("patches append note versions without resending old clinical content", () => {
  const before = seed(),
    after = structuredClone(before);
  after.notes[0].versions.push({
    body: "fictional new version",
    createdAt: new Date().toISOString(),
  });
  const patch = workspacePatch(before, after);
  expect(patch.notes[0].versions).toHaveLength(1);
  expect(applyPatch(before, patch).notes).toEqual(after.notes);
  expect(() => applyPatch(after, patch)).toThrow("revision conflict");
});
