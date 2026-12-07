import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  authorize,
  rateLimit,
  sameOrigin,
  safeError,
  touchSession,
} from "@/lib/server";
import { readJson } from "@/lib/request";
import { planBackup } from "@/lib/backup-format";
import {
  backupStorage,
  configuredBackups,
  DIRECT_ZIP_LIMIT,
  loadBackupSource,
  manualExportStorage,
} from "@/lib/backup-service";

export const maxDuration = 300;

const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
const backupQuery = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("all") }),
  z.object({ scope: z.literal("client"), clientId: z.uuid() }),
]);

export async function GET(request: Request) {
  try {
    const { db, user } = await authorize();
    const params = new URL(request.url).searchParams;
    if (!params.has("id")) {
      const [archives, runs] = await Promise.all([
        db
          .from("backup_archives")
          .select("id,month,kind,created_at,size_bytes,paths")
          .order("month", { ascending: false })
          .order("kind")
          .limit(100),
        db
          .from("backup_runs")
          .select("month,status,last_error,updated_at")
          .order("month", { ascending: false })
          .limit(1),
      ]);
      if (archives.error || runs.error)
        throw Error("Backup history unavailable");
      await touchSession(user.id);
      return Response.json(
        {
          scheduled: configuredBackups(),
          latest: runs.data?.[0] ?? null,
          backups: (archives.data || []).map((row) => ({
            id: row.id,
            month: row.month,
            kind: row.kind,
            size: Number(row.size_bytes),
            createdAt: row.created_at,
            parts: row.paths.length,
          })),
        },
        { headers: privateHeaders },
      );
    }

    const id = z.uuid().parse(params.get("id"));
    const part = z.coerce
      .number()
      .int()
      .positive()
      .max(1000)
      .parse(params.get("part") ?? "1");
    const result = await db
      .from("backup_archives")
      .select("month,kind,paths")
      .eq("id", id)
      .single();
    if (result.error || !result.data?.paths[part - 1])
      throw Error("Archive unavailable");
    const audit = await db.rpc("record_access", {
      access_action: "workspace_export",
      entity: id,
    });
    if (audit.error) throw Error("Export audit unavailable");
    const file = await (
      await backupStorage()
    ).createSignedUrl(result.data.paths[part - 1], 120, {
      download: `enso-${result.data.month}-${result.data.kind}-part-${part}.enso`,
    });
    if (file.error || !file.data) throw Error("Archive unavailable");
    await touchSession(user.id);
    return new Response(null, {
      status: 303,
      headers: { ...privateHeaders, Location: file.data.signedUrl },
    });
  } catch {
    return safeError();
  }
}

export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    const selection = backupQuery.parse(await readJson(request, 10000));
    await rateLimit(`export:${user.id}`, 8, 300);
    const clientId =
      selection.scope === "client" ? selection.clientId : undefined;
    const source = await loadBackupSource(db, clientId);
    const archive = planBackup(source.records, source.attachments, {
      createdAt: source.createdAt,
    });
    const name = selection.scope === "client" ? "enso-client" : "enso-practice";
    const audit = await db.rpc("record_access", {
      access_action: "workspace_export",
      entity: clientId || "practice",
    });
    if (audit.error) throw Error("Export audit unavailable");
    const first = await archive.zipPart(0, source.readFile);
    if (archive.partCount === 1 && first.byteLength <= DIRECT_ZIP_LIMIT) {
      await touchSession(user.id);
      return new Response(new Uint8Array(first), {
        headers: {
          ...privateHeaders,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${name}.zip"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (!configuredBackups())
      return Response.json(
        {
          error:
            "This export needs private backup storage for its files. A smaller client export may fit in one download.",
        },
        { status: 503, headers: privateHeaders },
      );
    const storage = await manualExportStorage();
    const batch = randomUUID();
    const files: { path: string; name: string }[] = [];
    try {
      for (let part = 0; part < archive.partCount; part += 1) {
        const bytes =
          part === 0 ? first : await archive.zipPart(part, source.readFile);
        const path = `manual/${batch}-part-${part + 1}.zip`;
        const saved = await storage.upload(path, bytes, {
          upsert: false,
          cacheControl: "0",
          contentType: "application/zip",
        });
        if (saved.error) throw Error("Private export staging failed");
        files.push({ path, name: `${name}-part-${part + 1}.zip` });
      }
      const downloads = await Promise.all(
        files.map(async (file) => {
          const result = await storage.createSignedUrl(file.path, 600, {
            download: file.name,
          });
          if (result.error || !result.data)
            throw Error("Private download unavailable");
          return { url: result.data.signedUrl, name: file.name };
        }),
      );
      await touchSession(user.id);
      return Response.json({ downloads }, { headers: privateHeaders });
    } catch {
      if (files.length) await storage.remove(files.map((file) => file.path));
      throw Error("Private export failed");
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Archive part exceeds storage limit"
    )
      return Response.json(
        {
          error:
            "This archive part exceeds the storage limit. No incomplete archive was published.",
        },
        { status: 413, headers: privateHeaders },
      );
    return safeError();
  }
}
