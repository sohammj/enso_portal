import { describe, it, expect, vi } from "vitest";
import { readCalendar, reconcileCalendar, mapIntakes } from "../lib/google";
import { seed, sampleIntake } from "../lib/seed";
const event = {
  id: "event-1",
  start: { dateTime: "2026-12-08T16:00:00+05:30" },
  end: { dateTime: "2026-12-08T17:00:00+05:30" },
  attendees: [{ email: "aarav@example.test" }],
};
describe("read-only calendar adapter", () => {
  it("follows pagination and preserves query parameters", async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ items: [event], nextPageToken: "page2" }),
      )
      .mockResolvedValueOnce(
        Response.json({ items: [], nextSyncToken: "cursor2" }),
      );
    const result = await readCalendar(
      "fake",
      "fictional-calendar",
      "cursor1",
      fake,
    );
    expect(result.events).toHaveLength(1);
    expect(result.cursor).toBe("cursor2");
    expect(fake.mock.calls[1][0]).toContain("syncToken=cursor1");
    expect(fake.mock.calls[1][0]).toContain("pageToken=page2");
    expect(fake.mock.calls.every((call) => !call[1].method)).toBe(true);
  });
  it("recovers expired cursors using a full sync", async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 410 }))
      .mockResolvedValueOnce(
        Response.json({ items: [event], nextSyncToken: "new" }),
      );
    const result = await readCalendar(
      "fake",
      "fictional-calendar",
      "expired",
      fake,
    );
    expect(result.full).toBe(true);
    expect(fake.mock.calls[1][0]).not.toContain("syncToken");
  });
  it("is idempotent and retains event identity on reschedule", () => {
    const s = seed();
    const first = reconcileCalendar(s, "fictional-calendar", [event]);
    const second = reconcileCalendar(first.state, "fictional-calendar", [
      event,
    ]);
    expect(second.state.appointments).toHaveLength(s.appointments.length);
    expect(second.state.appointments[1].id).toBe(s.appointments[1].id);
  });
  it("handles cancellations even without event start/end", () => {
    const s = seed();
    const result = reconcileCalendar(s, "fictional-calendar", [
      { id: "event-1", status: "cancelled" },
    ]);
    expect(result.state.appointments[1].status).toBe("cancelled");
  });
  it("never guesses ambiguous attendee identities", () => {
    const s = seed();
    const result = reconcileCalendar(s, "other", [
      {
        ...event,
        attendees: [
          { email: "mira@example.test" },
          { email: "aarav@example.test" },
        ],
      },
    ]);
    expect(result.state.appointments.at(-1)?.clientId).toBeNull();
    expect(result.issues.some((i) => i.code === "AMBIGUOUS_CLIENT")).toBe(true);
  });
  it("reports invalid durations and all-day events", () => {
    const result = reconcileCalendar(seed(), "other", [
      { id: "all-day", start: { date: "2026-12-08" } },
      { ...event, end: { dateTime: "2026-12-08T18:00:00+05:30" } },
    ]);
    expect(result.issues.map((i) => i.code)).toEqual([
      "ALL_DAY_SKIPPED",
      "DURATION_INVALID",
    ]);
  });
  it("full sync marks vanished source events cancelled", () => {
    const result = reconcileCalendar(seed(), "fictional-calendar", [], true);
    expect(result.state.appointments[1].status).toBe("cancelled");
  });
});
describe("intake adapter", () => {
  it("stores original responses and avoids duplicates on replay", () => {
    const mapping = Object.fromEntries(
      Object.keys(sampleIntake).map((k) => [k, k]),
    );
    const response = {
      responseId: "fictional-1",
      createTime: "2026-12-07T05:00:00Z",
      answers: Object.fromEntries(
        Object.entries(sampleIntake).map(([k, v]) => [
          k,
          {
            textAnswers: {
              answers: (Array.isArray(v) ? v : [v]).map((value) => ({
                value: String(value),
              })),
            },
          },
        ]),
      ),
    };
    const first = mapIntakes([], "form", [response], mapping as never);
    const second = mapIntakes(first, "form", [response], mapping as never);
    expect(second).toHaveLength(1);
    expect(second[0].raw).toEqual(response);
    expect(second[0].mapped.stress).toBe(3);
    expect(second[0].status).toBe("review");
  });
});
