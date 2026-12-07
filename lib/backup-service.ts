import { createCipheriv, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { unseal } from "./crypto";
import type { Appointment, Client, Note, Submission } from "./domain";
import {
  planBackup,
  previousIndiaMonth,
  selectMonthlyRecords,
  type BackupAttachment,
  type BackupRecords,
} from "./backup-format";

export const ARCHIVE_BUCKET = "enso-backups";
export const ENCRYPTION_MAGIC = "ENSOBK01";
export const DIRECT_ZIP_LIMIT = 4 * 1024 * 1024;
type Row = Record<string, unknown>;
type BackupSource = Awaited<ReturnType<typeof loadBackupSource>>;

function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error("Backup storage is not configured");
  return value;
}

const serverOnlyAuth = { persistSession: false, autoRefreshToken: false };

export function configuredBackups() {
  try {
    backupSettings();
    required("BACKUP_SERVICE_ROLE_KEY");
    return !!process.env.CRON_SECRET;
  } catch {
    return false;
  }
}

function backupSettings() {
  const url = new URL(required("BACKUP_STORAGE_URL"));
  const main = new URL(required("NEXT_PUBLIC_SUPABASE_URL"));
  if (
    url.protocol !== "https:" ||
    url.origin === main.origin ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Use a separate HTTPS backup Storage project");
  const key = Buffer.from(required("BACKUP_ENCRYPTION_KEY"), "base64");
  if (key.length !== 32) throw Error("Invalid backup encryption key");
  return {
    url: url.origin,
    storageKey: required("BACKUP_STORAGE_SERVICE_ROLE_KEY"),
    key,
  };
}

async function privateBucket(bucket: string) {
  const { url, storageKey } = backupSettings();
  const storage = createClient(url, storageKey, {
    auth: serverOnlyAuth,
  }).storage;
  const info = await storage.getBucket(bucket);
  if (info.error || !info.data || info.data.public !== false)
    throw Error("Private backup bucket is unavailable");
  return storage.from(bucket);
}

export function backupStorage() {
  return privateBucket(ARCHIVE_BUCKET);
}

function primaryBackupClient() {
  return createClient(
    required("NEXT_PUBLIC_SUPABASE_URL"),
    required("BACKUP_SERVICE_ROLE_KEY"),
    { auth: serverOnlyAuth },
  );
}

const timestamp = (value: unknown) => new Date(String(value)).toISOString();

export async function loadBackupSource(
  db: SupabaseClient,
  clientId?: string,
  month?: string,
) {
  const snapshot = await db.rpc("read_backup_snapshot", {
    target_client: clientId || null,
    change_since: month ? `${month}-01T00:00:00+05:30` : null,
  });
  if (snapshot.error || !snapshot.data)
    throw Error("Backup source unavailable");
  const raw = snapshot.data as Record<string, unknown>;
  const versions = new Map<string, Note["versions"]>();
  for (const row of raw.versions as Row[]) {
    const id = String(row.note_id);
    const list = versions.get(id) || [];
    list.push({
      body: unseal<{ body: string }>(row.payload, `note:${id}:${row.version}`)
        .body,
      createdAt: timestamp(row.created_at),
    });
    versions.set(id, list);
  }
  const records: BackupRecords = {
    clients: (raw.clients as Row[]).map((row) => ({
      ...unseal<Client>(row.payload, `client:${row.id}`),
      id: String(row.id),
      code: String(row.code),
      status: row.status as Client["status"],
      createdAt: timestamp(row.created_at),
    })),
    appointments: (raw.appointments as Row[]).map((row) => ({
      ...unseal<Appointment>(row.payload, `appointment:${row.id}`),
      id: String(row.id),
      clientId: (row.client_id ?? null) as Appointment["clientId"],
      start: timestamp(row.starts_at),
      end: timestamp(row.ends_at),
      status: row.status as Appointment["status"],
      source: row.source as Appointment["source"],
      externalId: row.external_id ? String(row.external_id) : undefined,
    })),
    notes: (raw.notes as Row[]).map((row) => ({
      id: String(row.id),
      clientId: String(row.client_id),
      appointmentId: row.appointment_id ? String(row.appointment_id) : null,
      versions: versions.get(String(row.id)) || [],
    })),
    submissions: (raw.submissions as Row[]).map((row) => ({
      ...unseal<Submission>(row.payload, `submission:${row.id}`),
      id: String(row.id),
      externalId: String(row.external_id),
      clientId: (row.client_id ?? null) as Submission["clientId"],
      status: row.status as Submission["status"],
      receivedAt: timestamp(row.received_at),
    })),
  };
  if (clientId && !records.clients.some((client) => client.id === clientId))
    throw Error("Client unavailable");

  const paths = new Map<string, string>();
  const attachments: BackupAttachment[] = (raw.attachments as Row[]).map(
    (row) => {
      const id = String(row.id);
      paths.set(id, String(row.object_path));
      const metadata = unseal<Pick<BackupAttachment, "name" | "size" | "type">>(
        row.payload,
        `attachment:${id}`,
      );
      return {
        ...metadata,
        id,
        clientId: String(row.client_id),
        appointmentId: row.appointment_id ? String(row.appointment_id) : null,
        createdAt: timestamp(row.created_at),
      };
    },
  );

  return {
    records,
    attachments,
    createdAt: timestamp(raw.createdAt),
    changes: raw.changes as Parameters<typeof selectMonthlyRecords>[3],
    async readFile(id: string) {
      const path = paths.get(id);
      if (!path) throw Error("Attachment unavailable");
      const file = await db.storage.from("clinical").download(path);
      if (file.error || !file.data) throw Error("Attachment unavailable");
      return new Uint8Array(await file.data.arrayBuffer());
    },
  };
}

export function encryptArchive(zip: Uint8Array, key: Buffer) {
  const magic = Buffer.from(ENCRYPTION_MAGIC);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(magic);
  const ciphertext = Buffer.concat([cipher.update(zip), cipher.final()]);
  return Buffer.concat([magic, nonce, cipher.getAuthTag(), ciphertext]);
}

async function uploadEncrypted(
  store: Awaited<ReturnType<typeof backupStorage>>,
  source: BackupSource,
  month: string,
  token: string,
  kind: "monthly" | "full",
  uploaded: string[],
) {
  const { records, attachments } =
    kind === "monthly"
      ? selectMonthlyRecords(
          source.records,
          source.attachments,
          month,
          source.changes,
        )
      : source;
  const archive = planBackup(records, attachments, {
    createdAt: source.createdAt,
    ...(kind === "monthly" ? { month } : {}),
  });
  const { key } = backupSettings();
  const paths: string[] = [];
  let size = 0;
  for (let part = 0; part < archive.partCount; part += 1) {
    const bytes = encryptArchive(
      await archive.zipPart(part, source.readFile),
      key,
    );
    const path = `snapshots/${month}/${token}/${kind}-part-${part + 1}.enso`;
    const saved = await store.upload(path, bytes, {
      upsert: false,
      contentType: "application/octet-stream",
      cacheControl: "0",
    });
    if (saved.error) throw Error("Private archive upload failed");
    uploaded.push(path);
    paths.push(path);
    size += bytes.byteLength;
  }
  return { kind, size, paths };
}

export async function runMonthlyBackup(now = new Date()) {
  const db = primaryBackupClient();
  const store = await backupStorage();
  const month = previousIndiaMonth(now);
  const claimed = await db.rpc("claim_backup_month", { backup_month: month });
  if (claimed.error) throw Error("Backup claim failed");
  if (!claimed.data) return { month, status: "already-ready-or-running" };
  const token = String(claimed.data);
  const uploaded: string[] = [];
  let publishAttempted = false;
  try {
    const source = await loadBackupSource(db, undefined, month);
    const monthly = await uploadEncrypted(
      store,
      source,
      month,
      token,
      "monthly",
      uploaded,
    );
    const full = await uploadEncrypted(
      store,
      source,
      month,
      token,
      "full",
      uploaded,
    );
    publishAttempted = true;
    const published = await db.rpc("finish_backup_month", {
      backup_month: month,
      backup_token: token,
      archives: [monthly, full],
    });
    if (published.error || published.data !== true)
      throw Error("Backup publication failed");
    return { month, status: "ready" };
  } catch {
    // A network failure during publication may happen after commit. Keep the
    // ciphertext rather than deleting files a published manifest may reference.
    if (!publishAttempted && uploaded.length) await store.remove(uploaded);
    await db.rpc("fail_backup_month", {
      backup_month: month,
      backup_token: token,
    });
    throw Error("Scheduled backup failed");
  }
}

export function manualExportStorage() {
  return privateBucket("enso-export-staging");
}

export async function pruneManualExports(now = new Date()) {
  const store = await manualExportStorage();
  const cutoff = now.getTime() - 24 * 60 * 60_000;
  let removedCount = 0;
  for (let batch = 0; batch < 20; batch += 1) {
    const files = await store.list("manual", {
      limit: 100,
      sortBy: { column: "created_at", order: "asc" },
    });
    if (files.error || !files.data)
      throw Error("Temporary export listing failed");
    const expired = files.data.filter(
      (file) => Date.parse(file.created_at || "") <= cutoff,
    );
    if (!expired.length) break;
    const removed = await store.remove(
      expired.map((file) => `manual/${file.name}`),
    );
    if (removed.error) throw Error("Temporary export cleanup failed");
    removedCount += expired.length;
  }
  return removedCount;
}
