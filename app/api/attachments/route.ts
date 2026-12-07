import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
import { seal, unseal } from "@/lib/crypto";
import {
  Attachment,
  attachmentMime,
  MAX_ATTACHMENT_SIZE,
} from "@/lib/attachments";

const attachmentColumns =
  "id,client_id,appointment_id,object_path,payload,created_at";
type AttachmentRow = {
  id: string;
  client_id: string;
  appointment_id: string | null;
  payload: unknown;
  created_at: string;
};

function attachmentSummary(row: AttachmentRow): Attachment {
  const { name, size } = unseal<{ name: string; size: number }>(
    row.payload,
    `attachment:${row.id}`,
  );
  return {
    id: row.id,
    clientId: row.client_id,
    appointmentId: row.appointment_id,
    createdAt: row.created_at,
    name,
    size,
    url: `/api/attachments?id=${row.id}`,
  };
}
export async function GET(request: Request) {
  try {
    const { db, user } = await authorize();
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (id) {
      z.uuid().parse(id);
      const { data: row, error } = await db
        .from("attachments")
        .select(attachmentColumns)
        .eq("id", id)
        .single();
      if (error || !row) throw Error("Not found");
      const file = await db.storage.from("clinical").download(row.object_path);
      if (file.error) throw file.error;
      const meta = unseal<{ name: string; type: string }>(
        row.payload,
        `attachment:${id}`,
      );
      const audit = await db.rpc("record_access", {
        access_action: "attachment_download",
        entity: id,
      });
      if (audit.error) throw audit.error;
      await touchSession(user.id);
      return new Response(file.data, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${meta.name.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const clientId = z.uuid().parse(params.get("clientId"));
    const attachments: Attachment[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db
        .from("attachments")
        .select(attachmentColumns)
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      attachments.push(...data.map(attachmentSummary));
      if (data.length < pageSize) break;
    }
    await touchSession(user.id);
    return Response.json(attachments);
  } catch {
    return safeError();
  }
}
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    if (Number(request.headers.get("content-length") || 0) > 3500000)
      return Response.json(
        { error: "Maximum file size is 3 MB" },
        { status: 413 },
      );
    const form = await request.formData();
    const clientId = z.uuid().parse(form.get("clientId"));
    const appointmentId = z.uuid().nullable().parse(form.get("appointmentId"));
    const file = form.get("file");
    if (
      !(file instanceof File) ||
      file.size > MAX_ATTACHMENT_SIZE ||
      file.size === 0
    )
      throw Error("Invalid file");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = attachmentMime(bytes);
    if (!type || (file.type && file.type !== type))
      throw Error("Invalid file type");
    const { data: client, error: clientError } = await db
      .from("clients")
      .select("id")
      .eq("id", clientId)
      .single();
    if (clientError || !client) throw Error("Client not found");
    if (appointmentId) {
      const { data: appointment, error } = await db
        .from("appointments")
        .select("id")
        .eq("id", appointmentId)
        .eq("client_id", clientId)
        .single();
      if (error || !appointment)
        throw Error("Session does not belong to client");
    }
    const id = randomUUID();
    const path = `${clientId}/${id}`;
    const uploaded = await db.storage.from("clinical").upload(path, bytes, {
      contentType: type,
      upsert: false,
      cacheControl: "0",
    });
    if (uploaded.error) throw uploaded.error;
    const metadata = {
      id,
      client_id: clientId,
      appointment_id: appointmentId,
      object_path: path,
      payload: seal(
        { name: file.name.slice(0, 200), size: file.size, type },
        `attachment:${id}`,
      ),
    };
    const inserted = await db
      .from("attachments")
      .insert(metadata)
      .select(attachmentColumns)
      .single();
    if (inserted.error) {
      await db.storage.from("clinical").remove([path]);
      throw inserted.error;
    }
    await touchSession(user.id);
    return Response.json(attachmentSummary(inserted.data), { status: 201 });
  } catch {
    return safeError();
  }
}
