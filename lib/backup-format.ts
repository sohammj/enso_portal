import { strToU8, zipSync } from "fflate";
import type { PortalState } from "./domain";

export type BackupAttachment = {
  id: string;
  clientId: string;
  appointmentId?: string | null;
  name: string;
  size: number;
  type?: string;
  createdAt?: string;
};

export type BackupRecords = Pick<
  PortalState,
  "clients" | "appointments" | "notes" | "submissions"
>;

type BackupChange = { action: string; entityId: string; at: string };

export const MAX_BACKUP_PART_BYTES = 32 * 1024 * 1024;
const TARGET_FILE_BYTES = 20 * 1024 * 1024;

export function previousIndiaMonth(now: Date) {
  const india = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
}

function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw Error("Invalid backup month");
  const start = Date.parse(`${month}-01T00:00:00+05:30`);
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5));
  const end = Date.UTC(year, monthNumber, 1) - 330 * 60_000;
  return { start, end };
}

export function selectMonthlyRecords(
  records: BackupRecords,
  attachments: BackupAttachment[],
  month: string,
  changes: BackupChange[] = [],
) {
  const { start, end } = monthBounds(month);
  const inMonth = (date?: string) => {
    const value = date ? Date.parse(date) : NaN;
    return value >= start && value < end;
  };
  const updated = (table: string) =>
    new Set(
      changes
        .filter(
          (change) =>
            inMonth(change.at) && change.action.startsWith(`${table}:`),
        )
        .map((change) => change.entityId),
    );
  const changedClients = updated("clients");
  const changedSessions = updated("appointments");
  const changedSubmissions = updated("form_submissions");
  const sessions = new Set(
    records.appointments
      .filter(
        (session) => inMonth(session.start) || changedSessions.has(session.id),
      )
      .map((session) => session.id),
  );
  const notes = records.notes.filter(
    (note) =>
      (note.appointmentId && sessions.has(note.appointmentId)) ||
      note.versions.some((version) => inMonth(version.createdAt)),
  );
  const files = attachments.filter(
    (file) =>
      (file.appointmentId && sessions.has(file.appointmentId)) ||
      inMonth(file.createdAt),
  );
  // Retain the session context of a note revision or upload from this month.
  for (const item of [...notes, ...files])
    if (item.appointmentId) sessions.add(item.appointmentId);
  const appointments = records.appointments.filter((item) =>
    sessions.has(item.id),
  );
  const submissions = records.submissions.filter(
    (item) => inMonth(item.receivedAt) || changedSubmissions.has(item.id),
  );
  const clients = new Set(
    [...notes, ...files, ...appointments, ...submissions]
      .map((item) => item.clientId)
      .filter(Boolean),
  );
  return {
    records: {
      clients: records.clients.filter(
        (client) =>
          clients.has(client.id) ||
          changedClients.has(client.id) ||
          inMonth(client.createdAt),
      ),
      appointments,
      notes,
      submissions,
    },
    attachments: files,
  };
}

export function selectClientRecords<T extends BackupAttachment>(
  records: BackupRecords,
  attachments: T[],
  clientId: string,
) {
  const clients = records.clients.filter((client) => client.id === clientId);
  if (!clients.length) throw Error("Client unavailable");
  return {
    records: {
      clients,
      appointments: records.appointments.filter(
        (item) => item.clientId === clientId,
      ),
      notes: records.notes.filter((item) => item.clientId === clientId),
      submissions: records.submissions.filter(
        (item) => item.clientId === clientId,
      ),
    },
    attachments: attachments.filter((item) => item.clientId === clientId),
  };
}

function safeSegment(value: string) {
  const safe = value
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 120);
  return safe || "file";
}

export function planBackup(
  records: BackupRecords,
  attachments: BackupAttachment[],
  {
    demo = false,
    month,
    createdAt = new Date().toISOString(),
  }: { demo?: boolean; month?: string; createdAt?: string } = {},
) {
  const clientPaths = new Map(
    records.clients.map((client) => [
      client.id,
      `clients/${safeSegment(client.code)}`,
    ]),
  );
  const sessionPaths = new Map(
    records.appointments.map((session) => [
      session.id,
      `${clientPaths.get(session.clientId || "") || "unlinked"}/sessions/${new Date(Date.parse(session.start) + 330 * 60_000).toISOString().slice(0, 10)}__${safeSegment(session.id)}`,
    ]),
  );
  const rootFor = (item: {
    clientId: string | null;
    appointmentId?: string | null;
  }) =>
    (item.appointmentId ? sessionPaths.get(item.appointmentId) : null) ||
    clientPaths.get(item.clientId || "") ||
    "unlinked";

  const parts: (BackupAttachment & { path: string })[][] = [[]];
  let currentBytes = 0;
  for (const attachment of attachments) {
    if (
      !Number.isSafeInteger(attachment.size) ||
      attachment.size < 1 ||
      attachment.size > MAX_BACKUP_PART_BYTES
    )
      throw Error("An attachment has an unsupported archive size");
    if (currentBytes && currentBytes + attachment.size > TARGET_FILE_BYTES) {
      parts.push([]);
      currentBytes = 0;
    }
    const path = `${rootFor(attachment)}/documents/${safeSegment(attachment.id)}__${safeSegment(attachment.name)}`;
    parts[parts.length - 1].push({ ...attachment, path });
    currentBytes += attachment.size;
  }

  const json = (value: unknown) =>
    strToU8(JSON.stringify(value, null, 2) + "\n");
  const base: Record<string, Uint8Array> = {
    "README.txt": strToU8(
      [
        demo
          ? "Fictional Enso Mind Matters practice export."
          : "Confidential Enso Mind Matters practice export.",
        month
          ? `Monthly activity for ${month} (Asia/Kolkata).`
          : "Complete export for the selected scope.",
        "The manifest maps client and session IDs to files. Note versions are numbered by date of entry.",
        "Clients and sessions each have their own folders. Extract every part into the same private folder.",
        "Plain ZIP exports contain confidential records. Store them on an encrypted device.",
      ].join("\n") + "\n",
    ),
    "manifest.json": json({
      format: "enso-portable-backup",
      version: 1,
      demo,
      createdAt,
      month: month ?? null,
      partCount: parts.length,
      clients: records.clients.map((client) => ({
        id: client.id,
        path: clientPaths.get(client.id),
      })),
      sessions: records.appointments.map((session) => ({
        id: session.id,
        path: sessionPaths.get(session.id),
      })),
      attachments: parts.flatMap((files, i) =>
        files.map((file) => ({ ...file, part: i + 1 })),
      ),
    }),
  };
  for (const client of records.clients)
    base[`${clientPaths.get(client.id)}/client.json`] = json(client);
  for (const session of records.appointments)
    base[`${sessionPaths.get(session.id)}/session.json`] = json(session);
  for (const submission of records.submissions)
    base[`${rootFor(submission)}/intake/${safeSegment(submission.id)}.json`] =
      json(submission);
  for (const note of records.notes) {
    const path = `${rootFor(note)}/notes/${safeSegment(note.id)}`;
    base[`${path}/history.json`] = json(note);
    note.versions.forEach((version, i) => {
      base[`${path}/version-${String(i + 1).padStart(3, "0")}.txt`] = strToU8(
        `${version.createdAt}\n\n${version.body}\n`,
      );
    });
  }

  return {
    partCount: parts.length,
    async zipPart(
      index: number,
      readFile: (id: string) => Promise<Uint8Array>,
    ) {
      const files = parts[index];
      if (!files) throw Error("Invalid archive part");
      const entries: Record<string, Uint8Array> =
        index === 0 ? { ...base } : {};
      entries[`PART-${index + 1}.txt`] = strToU8(
        `Enso export part ${index + 1} of ${parts.length}. Extract all parts to the same folder.\n`,
      );
      for (const file of files) {
        const bytes = await readFile(file.id);
        if (bytes.byteLength !== file.size)
          throw Error("Attachment changed during export");
        entries[file.path] = bytes;
      }
      if (Object.keys(entries).length > 65000)
        throw Error("Archive part exceeds storage limit");
      const zip = zipSync(entries, { level: 3 });
      if (zip.byteLength > MAX_BACKUP_PART_BYTES)
        throw Error("Archive part exceeds storage limit");
      return zip;
    },
  };
}
