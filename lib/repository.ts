import { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  Client,
  Appointment,
  Note,
  Submission,
  PortalState,
  clientSchema,
  appointmentSchema,
  intakeSchema,
  clientImportSchema,
  matches,
  conflict,
} from "./domain";
import { seal, unseal } from "./crypto";
const noteSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  appointmentId: z.uuid().nullable(),
  versions: z
    .array(
      z.object({
        body: z.string().trim().min(1).max(30000),
        createdAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(1000),
});
// Alternatives for optional original answers avoid injecting default text into old history.
const mappedIntakeSchema = intakeSchema
  .extend({
    gender: intakeSchema.shape.gender.removeDefault(),
    emergencyContact: intakeSchema.shape.emergencyContact.removeDefault(),
    medication: intakeSchema.shape.medication.removeDefault(),
  })
  .partial();
const submissionSchema = z.object({
  id: z.uuid(),
  externalId: z.string().min(1).max(100000),
  source: z.enum(["intake", "client-import"]),
  raw: z.record(z.string(), z.unknown()),
  mapped: mappedIntakeSchema,
  clientId: z.uuid().nullable(),
  status: z.enum(["review", "matched", "rejected"]),
  receivedAt: z.iso.datetime(),
  responseTime: z.iso.datetime().optional(),
  partialIntakeReviewed: z.literal(true).optional(),
  mapping: z.record(z.string(), z.string()).optional(),
  mappingHistory: z
    .array(
      z.object({ mapped: mappedIntakeSchema, createdAt: z.iso.datetime() }),
    )
    .max(100)
    .optional(),
  error: z.string().max(200).optional(),
});
export const stateSchema = z.object({
  clients: z.array(clientSchema).max(10000),
  appointments: z.array(appointmentSchema).max(50000),
  notes: z.array(noteSchema).max(50000),
  submissions: z.array(submissionSchema).max(20000),
  audit: z.array(z.unknown()).max(50000),
});
function assertQuery<T>(result: { data: T | null; error: unknown }): T {
  if (result.error || result.data === null)
    throw Error("Database operation failed");
  return result.data;
}
export async function loadWorkspace(db: SupabaseClient, background = false) {
  // A read RPC provides one consistent MVCC snapshot, including the revision.
  const snapshot = assertQuery(
    await db.rpc(background ? "read_integration_workspace" : "read_workspace"),
  ) as Record<string, unknown>;
  const clients = (snapshot.clients as Record<string, unknown>[]).map((r) => ({
    ...unseal<Client>(r.payload, `client:${r.id}`),
    id: r.id,
    status: r.status,
    code: r.code,
    createdAt: new Date(String(r.created_at)).toISOString(),
  })) as Client[];
  const appointments = (snapshot.appointments as Record<string, unknown>[]).map(
    (r) => ({
      ...unseal<Appointment>(r.payload, `appointment:${r.id}`),
      id: r.id,
      clientId: r.client_id,
      start: new Date(String(r.starts_at)).toISOString(),
      end: new Date(String(r.ends_at)).toISOString(),
      status: r.status,
      source: r.source,
      externalId: r.external_id || undefined,
    }),
  ) as Appointment[];
  const versions = snapshot.versions as Record<string, unknown>[];
  const notes = (snapshot.notes as Record<string, unknown>[]).map((r) => ({
    id: r.id,
    clientId: r.client_id,
    appointmentId: r.appointment_id,
    versions: versions
      .filter((v) => v.note_id === r.id)
      .sort((a, b) => Number(a.version) - Number(b.version))
      .map((v) => ({
        body: unseal<{ body: string }>(v.payload, `note:${r.id}:${v.version}`)
          .body,
        createdAt: new Date(String(v.created_at)).toISOString(),
      })),
  })) as Note[];
  const submissions = (snapshot.submissions as Record<string, unknown>[]).map(
    (r) => ({
      ...unseal<Submission>(r.payload, `submission:${r.id}`),
      id: r.id,
      clientId: r.client_id,
      status: r.status,
      receivedAt: new Date(String(r.received_at)).toISOString(),
    }),
  ) as Submission[];
  const audit = (snapshot.audit as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    at: String(r.at),
    action: String(r.action),
    entityId: String(r.entity_id),
  }));
  return {
    revision: Number(snapshot.revision),
    state: { clients, appointments, notes, submissions, audit } as PortalState,
  };
}
const sortableJson = (value: unknown) =>
  JSON.stringify(value, (_key, current: unknown) => {
    if (!current || typeof current !== "object" || Array.isArray(current))
      return current;
    const record = current as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    );
  });
const equal = (a: unknown, b: unknown) => sortableJson(a) === sortableJson(b);
export function validateTransition(
  before: PortalState,
  after: PortalState,
  source: "user" | "sync" = "user",
) {
  for (const collection of [
    "clients",
    "appointments",
    "notes",
    "submissions",
  ] as const) {
    const ids = after[collection].map((x) => x.id);
    if (new Set(ids).size !== ids.length) throw Error("Duplicate identifiers");
    if (before[collection].some((x) => !ids.includes(x.id)))
      throw Error("Deletion requires retention workflow");
  }
  for (const c of after.clients) {
    const old = before.clients.find((x) => x.id === c.id);
    if (old && (c.code !== old.code || c.createdAt !== old.createdAt))
      throw Error("Client identity is immutable");
    if (!old || c.email !== old.email || c.mobile !== old.mobile) {
      if (
        matches(
          after.clients.filter((x) => x.id !== c.id),
          c,
        ).length
      )
        throw Error("Duplicate client identity");
    }
  }
  for (const a of after.appointments) {
    const old = before.appointments.find((x) => x.id === a.id);
    if (a.clientId && !after.clients.some((c) => c.id === a.clientId))
      throw Error("Unknown client");
    if (
      source === "user" &&
      a.source !== "manual" &&
      (!old ||
        !equal(
          {
            ...a,
            clientId: old.clientId,
            manualMatch: old.manualMatch,
            status: old.status,
            localCancellation: old.localCancellation,
          },
          old,
        ) ||
        (a.status === old.status &&
          a.localCancellation !== old.localCancellation) ||
        (a.status !== old.status &&
          !(
            (a.status === "completed" &&
              old.status !== "cancelled" &&
              !a.localCancellation) ||
            (a.source === "calendar" &&
              a.status === "cancelled" &&
              a.localCancellation) ||
            (a.source === "calendar" &&
              old.localCancellation &&
              old.status === "cancelled" &&
              a.status === "confirmed" &&
              !a.localCancellation)
          )))
    )
      throw Error("External appointments are read-only");
    if (old && (a.source !== old.source || a.externalId !== old.externalId))
      throw Error("External identity is immutable");
    if (
      a.source !== "calendar" &&
      (!old || !equal(a, old)) &&
      conflict(a, after.appointments)
    )
      throw Error("Appointment conflict");
  }
  for (const n of after.notes) {
    if (!after.clients.some((c) => c.id === n.clientId))
      throw Error("Unknown client");
    if (
      n.appointmentId &&
      !after.appointments.some(
        (a) => a.id === n.appointmentId && a.clientId === n.clientId,
      )
    )
      throw Error("Session belongs to another client");
    const old = before.notes.find((x) => x.id === n.id);
    if (
      old &&
      (n.clientId !== old.clientId ||
        n.appointmentId !== old.appointmentId ||
        n.versions.length < old.versions.length ||
        !old.versions.every((v, i) => equal(v, n.versions[i])))
    )
      throw Error("Note history is immutable");
  }
  for (const s of after.submissions) {
    const old = before.submissions.find((x) => x.id === s.id);
    if (
      old &&
      (!equal(old.raw, s.raw) ||
        old.externalId !== s.externalId ||
        old.receivedAt !== s.receivedAt ||
        old.responseTime !== s.responseTime)
    )
      throw Error("Original intake is immutable");
    if (old && !equal(old.mapped, s.mapped)) {
      if (
        s.status !== "review" ||
        s.mappingHistory?.length !== (old.mappingHistory?.length || 0) + 1 ||
        !equal(s.mappingHistory.at(-1)?.mapped, old.mapped) ||
        !(old.mappingHistory || []).every((v, i) =>
          equal(v, s.mappingHistory?.[i]),
        )
      )
        throw Error("Mapping history required");
    }
    if ((s.status === "matched") !== !!s.clientId)
      throw Error("Invalid matching state");
    if (s.clientId && !after.clients.some((c) => c.id === s.clientId))
      throw Error("Unknown match");
    if (s.partialIntakeReviewed) {
      const reviewed =
        old?.status === "matched" && old.partialIntakeReviewed && equal(old, s);
      if (!reviewed) {
        if (
          !old ||
          old.status !== "review" ||
          s.source !== "intake" ||
          !s.externalId.startsWith("import:") ||
          s.status !== "matched"
        )
          throw Error("Historical partial intake review required");
        const directory = clientImportSchema.parse(s.mapped);
        const existing = before.clients.find(
          (client) => client.id === s.clientId,
        );
        if (!existing || !matches([existing], directory).length)
          throw Error("An existing client with a matching contact is required");
      }
    } else if (s.status === "matched" && (!old || !equal(old, s))) {
      (s.source === "client-import" ? clientImportSchema : intakeSchema).parse(
        s.mapped,
      );
    }
    if (old && old.status !== "review" && !equal(old, s))
      throw Error("Reviewed intake is immutable");
  }
}
export async function saveWorkspace(
  db: SupabaseClient,
  before: PortalState,
  after: PortalState,
  revision: number,
  source: "user" | "sync" = "user",
  background = false,
) {
  validateTransition(before, after, source);
  const changed = <T extends { id: string }>(rows: T[], old: T[]) =>
    rows.filter(
      (row) =>
        !equal(
          row,
          old.find((x) => x.id === row.id),
        ),
    );
  const changes = {
    clients: changed(after.clients, before.clients).map((c) => ({
      id: c.id,
      code: c.code,
      status: c.status,
      created_at: c.createdAt,
      payload: seal(c, `client:${c.id}`),
    })),
    appointments: changed(after.appointments, before.appointments).map((a) => ({
      id: a.id,
      client_id: a.clientId,
      starts_at: a.start,
      ends_at: a.end,
      status: a.status,
      source: a.source,
      external_id: a.externalId || null,
      payload: seal(a, `appointment:${a.id}`),
    })),
    notes: after.notes
      .filter((n) => !before.notes.some((x) => x.id === n.id))
      .map((n) => ({
        id: n.id,
        client_id: n.clientId,
        appointment_id: n.appointmentId,
      })),
    versions: after.notes.flatMap((n) =>
      n.versions
        .slice(before.notes.find((x) => x.id === n.id)?.versions.length || 0)
        .map((v, i) => ({
          note_id: n.id,
          version:
            (before.notes.find((x) => x.id === n.id)?.versions.length || 0) +
            i +
            1,
          payload: seal(
            { body: v.body },
            `note:${n.id}:${(before.notes.find((x) => x.id === n.id)?.versions.length || 0) + i + 1}`,
          ),
        })),
    ),
    submissions: changed(after.submissions, before.submissions).map((s) => ({
      id: s.id,
      external_id: s.externalId,
      client_id: s.clientId,
      status: s.status,
      received_at: s.receivedAt,
      payload: seal(s, `submission:${s.id}`),
    })),
  };
  if (Object.values(changes).every((rows) => rows.length === 0))
    return loadWorkspace(db, background);
  assertQuery(
    await db.rpc("commit_workspace", { expected_revision: revision, changes }),
  );
  return loadWorkspace(db, background);
}
