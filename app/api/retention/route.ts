import { readJson } from "@/lib/request";
import { z } from "zod";
import { authorize, sameOrigin, safeError } from "@/lib/server";
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db } = await authorize();
    const body = z
      .object({
        clientId: z.uuid(),
        confirmation: z.string().regex(/^ENSO-\d{4,}$/),
      })
      .parse(await readJson(request, 10000));
    const prepared = await db.rpc("prepare_client_purge", {
      client_uuid: body.clientId,
      confirmation: body.confirmation,
    });
    if (prepared.error) throw prepared.error;
    const paths = prepared.data as string[];
    for (let i = 0; i < paths.length; i += 100) {
      const removed = await db.storage
        .from("clinical")
        .remove(paths.slice(i, i + 100));
      if (removed.error) throw removed.error;
    }
    const finished = await db.rpc("finish_client_purge", {
      client_uuid: body.clientId,
    });
    if (finished.error) throw finished.error;
    return Response.json({ ok: true });
  } catch {
    return safeError();
  }
}
