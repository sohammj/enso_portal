import { PortalState } from "./domain";
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function workspacePatch(before: PortalState, after: PortalState) {
  return {
    clients: after.clients.filter(
      (c) =>
        !equal(
          c,
          before.clients.find((x) => x.id === c.id),
        ),
    ),
    appointments: after.appointments.filter(
      (a) =>
        !equal(
          a,
          before.appointments.find((x) => x.id === a.id),
        ),
    ),
    submissions: after.submissions.filter(
      (s) =>
        !equal(
          s,
          before.submissions.find((x) => x.id === s.id),
        ),
    ),
    notes: after.notes
      .filter(
        (n) =>
          !equal(
            n,
            before.notes.find((x) => x.id === n.id),
          ),
      )
      .map((n) => {
        const old = before.notes.find((x) => x.id === n.id);
        return {
          ...n,
          expectedVersions: old?.versions.length || 0,
          versions: n.versions.slice(old?.versions.length || 0),
        };
      }),
  };
}
export function applyPatch(
  before: PortalState,
  patch: ReturnType<typeof workspacePatch>,
): PortalState {
  function merge<T extends { id: string }>(old: T[], updates: T[]) {
    const updatesMap = new Map(updates.map((u) => [u.id, u]));
    if (updatesMap.size !== updates.length)
      throw Error("Duplicate patch identifiers");
    return [
      ...old.map((x) => updatesMap.get(x.id) || x),
      ...updates.filter((x) => !old.some((o) => o.id === x.id)),
    ];
  }
  return {
    ...before,
    clients: merge(before.clients, patch.clients),
    appointments: merge(before.appointments, patch.appointments),
    submissions: merge(before.submissions, patch.submissions),
    notes: merge(
      before.notes,
      patch.notes.map((n) => {
        const old = before.notes.find((x) => x.id === n.id);
        if ((old?.versions.length || 0) !== n.expectedVersions)
          throw Error("Note revision conflict");
        return {
          id: n.id,
          clientId: n.clientId,
          appointmentId: n.appointmentId,
          versions: [...(old?.versions || []), ...n.versions],
        };
      }),
    ),
  };
}
