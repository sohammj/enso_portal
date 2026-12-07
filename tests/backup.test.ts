import { createDecipheriv, randomBytes } from "node:crypto";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  planBackup,
  previousIndiaMonth,
  selectClientRecords,
  selectMonthlyRecords,
  type BackupAttachment,
  type BackupRecords,
} from "../lib/backup-format";
import { encryptArchive } from "../lib/backup-service";

const client = {
  id: "client-1",
  code: "ENSO-0001",
  name: "Fictional One",
  email: "one@example.test",
  mobile: "1234567890",
  age: 30,
  gender: "",
  emergencyContact: "",
  createdAt: "2026-08-01T00:00:00Z",
  status: "active" as const,
};

const session = {
  id: "session-1",
  clientId: client.id,
  title: "Therapy",
  start: "2026-11-30T20:00:00Z",
  end: "2026-11-30T21:00:00Z",
  status: "completed" as const,
  source: "manual" as const,
};

const records: BackupRecords = {
  clients: [client, { ...client, id: "client-2", code: "ENSO-0002" }],
  appointments: [
    session,
    { ...session, id: "session-2", clientId: "client-2" },
  ],
  notes: [
    {
      id: "note-1",
      clientId: client.id,
      appointmentId: session.id,
      versions: [
        {
          body: "Fictional first note revision",
          createdAt: "2026-11-30T20:00:00Z",
        },
        {
          body: "Fictional second note revision",
          createdAt: "2026-12-31T18:45:00Z",
        },
      ],
    },
    {
      id: "note-2",
      clientId: client.id,
      appointmentId: null,
      versions: [
        { body: "Client-level note", createdAt: "2026-12-16T08:00:00Z" },
      ],
    },
  ],
  submissions: [
    {
      id: "intake-1",
      source: "intake",
      clientId: client.id,
      externalId: "fictional",
      receivedAt: "2026-12-01T03:00:00Z",
      status: "matched",
      mapped: { name: "Fictional One" },
      raw: { Question: "Original answer" },
    },
  ],
};

const document = strToU8("%PDF-fake");
const attachment: BackupAttachment = {
  id: "attachment-1",
  clientId: client.id,
  appointmentId: session.id,
  name: "../fictional.pdf",
  size: document.byteLength,
  type: "application/pdf",
  createdAt: "2026-12-05T00:00:00Z",
};

describe("Enso portable backup", () => {
  it("exports the selected client's profile, original intake, all note versions and attachment bytes under IST session paths", async () => {
    const selected = selectClientRecords(records, [attachment], client.id);
    expect(selected.records.clients).toEqual([client]);
    const backup = planBackup(selected.records, selected.attachments);
    const zip = unzipSync(await backup.zipPart(0, async () => document));
    const prefix = "clients/ENSO-0001/sessions/2026-12-01__session-1";
    expect(
      Object.keys(zip).some((name) => name.startsWith("clients/ENSO-0002")),
    ).toBe(false);
    expect(strFromU8(zip[`${prefix}/notes/note-1/version-001.txt`])).toContain(
      "first note revision",
    );
    expect(strFromU8(zip[`${prefix}/notes/note-1/version-002.txt`])).toContain(
      "second note revision",
    );
    expect(
      strFromU8(zip["clients/ENSO-0001/notes/note-2/version-001.txt"]),
    ).toContain("Client-level");
    expect(strFromU8(zip["clients/ENSO-0001/intake/intake-1.json"])).toContain(
      "Original answer",
    );
    const manifest = JSON.parse(strFromU8(zip["manifest.json"]));
    expect(manifest.attachments[0]).toMatchObject({
      appointmentId: "session-1",
      part: 1,
    });
    const attachmentPath = manifest.attachments[0].path as string;
    expect(attachmentPath).toContain(`${prefix}/documents/`);
    expect(attachmentPath.split("/")).not.toContain("..");
    expect(zip[attachmentPath]).toEqual(document);
  });

  it("fails before handing back an incomplete ZIP when an attachment cannot be read", async () => {
    const backup = planBackup(records, [attachment]);
    await expect(
      backup.zipPart(0, async () => new Uint8Array()),
    ).rejects.toThrow("Attachment changed");
  });

  it("creates separate ZIP parts before attachment data exceeds the per-part budget", async () => {
    const payload = new Uint8Array(12 * 1024 * 1024);
    const backup = planBackup(records, [
      { ...attachment, size: payload.byteLength },
      { ...attachment, id: "attachment-2", size: payload.byteLength },
    ]);
    expect(backup.partCount).toBe(2);
    const first = unzipSync(await backup.zipPart(0, async () => payload));
    const second = unzipSync(await backup.zipPart(1, async () => payload));
    const manifest = JSON.parse(strFromU8(first["manifest.json"]));
    expect(
      manifest.attachments.map((item: { part: number }) => item.part),
    ).toEqual([1, 2]);
    expect(first[manifest.attachments[0].path].byteLength).toBe(
      payload.byteLength,
    );
    expect(second[manifest.attachments[1].path].byteLength).toBe(
      payload.byteLength,
    );
    expect(first[manifest.attachments[1].path]).toBeUndefined();
  });

  it("uses the Asia/Kolkata month boundary and preserves session context for later activity", () => {
    expect(previousIndiaMonth(new Date("2026-12-31T18:29:59Z"))).toBe(
      "2026-11",
    );
    expect(previousIndiaMonth(new Date("2026-12-31T18:30:00Z"))).toBe(
      "2026-12",
    );
    const december = selectMonthlyRecords(records, [attachment], "2026-12");
    expect(december.records.appointments).toHaveLength(2);
    expect(december.records.notes).toHaveLength(2);
    expect(december.attachments).toEqual([attachment]);
    const january = selectMonthlyRecords(records, [attachment], "2027-01");
    expect(january.records.appointments.map((item) => item.id)).toEqual([
      session.id,
    ]);
    expect(january.records.notes.map((item) => item.id)).toEqual(["note-1"]);
    expect(january.attachments).toEqual([]);
  });

  it("encrypts and authenticates the portable backup format", () => {
    const input = Buffer.from("Fictional archive content");
    const key = randomBytes(32);
    const encrypted = encryptArchive(input, key);
    expect(encrypted.subarray(0, 8).toString()).toBe("ENSOBK01");
    expect(encrypted.includes(input)).toBe(false);

    function decrypt(value: Buffer) {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        value.subarray(8, 20),
      );
      decipher.setAAD(value.subarray(0, 8));
      decipher.setAuthTag(value.subarray(20, 36));
      return Buffer.concat([
        decipher.update(value.subarray(36)),
        decipher.final(),
      ]);
    }
    expect(decrypt(encrypted)).toEqual(input);
    encrypted[encrypted.length - 1] ^= 1;
    expect(() => decrypt(encrypted)).toThrow();
  });
});
