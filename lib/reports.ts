import { PortalState } from "./domain";
export function monthInIndia(iso: string) {
  return new Date(Date.parse(iso) + 19800000).toISOString().slice(0, 7);
}
export function practiceReport(state: PortalState, from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00+05:30`),
    end = Date.parse(`${to}T23:59:59.999+05:30`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    from > to ||
    new Date(start + 19800000).toISOString().slice(0, 10) !== from ||
    new Date(end + 19800000).toISOString().slice(0, 10) !== to
  )
    throw Error("Invalid date range");
  const sessions = state.appointments.filter(
    (a) => Date.parse(a.start) >= start && Date.parse(a.start) <= end,
  );
  const registrations = state.clients.filter(
    (c) => Date.parse(c.createdAt) >= start && Date.parse(c.createdAt) <= end,
  );
  const attendedIds = new Set(
    sessions
      .filter((a) => a.status !== "cancelled" && a.clientId)
      .map((a) => a.clientId!),
  );
  const returning = [...attendedIds].filter((id) =>
    state.appointments.some(
      (a) =>
        a.clientId === id &&
        a.status === "completed" &&
        Date.parse(a.start) < start,
    ),
  );
  const months = new Map<
    string,
    { month: string; registrations: number; sessions: number }
  >();
  for (const c of registrations) {
    const key = monthInIndia(c.createdAt);
    const row = months.get(key) || {
      month: key,
      registrations: 0,
      sessions: 0,
    };
    row.registrations++;
    months.set(key, row);
  }
  for (const a of sessions) {
    const key = monthInIndia(a.start);
    const row = months.get(key) || {
      month: key,
      registrations: 0,
      sessions: 0,
    };
    row.sessions++;
    months.set(key, row);
  }
  return {
    sessions,
    registrations,
    newClients: attendedIds.size - returning.length,
    returningClients: returning.length,
    monthly: [...months.values()].sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
  };
}
