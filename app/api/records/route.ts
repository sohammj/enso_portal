import { readJson } from "@/lib/request";
import { z } from "zod";
import { applyPatch, workspacePatch } from "@/lib/patch";
import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
import { loadWorkspace, saveWorkspace, stateSchema } from "@/lib/repository";
export async function GET() {
  try {
    const { db, user } = await authorize();
    const result = await loadWorkspace(db);
    await db.rpc("record_access", {
      access_action: "workspace_read",
      entity: "workspace",
    });
    await touchSession(user.id);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return safeError();
  }
}
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    const body = (await readJson(request, 3 * 1024 * 1024)) as Record<
      string,
      unknown
    >;
    const before = await loadWorkspace(db);
    if (body.revision !== before.revision)
      return Response.json(
        {
          error:
            "Another session updated these records. Reload to review the latest version.",
        },
        { status: 409 },
      );
    const patch = z
      .object({
        clients: stateSchema.shape.clients,
        appointments: stateSchema.shape.appointments,
        submissions: stateSchema.shape.submissions,
        notes: z.array(
          stateSchema.shape.notes.element.extend({
            expectedVersions: z.number().int().min(0),
            versions: stateSchema.shape.notes.element.shape.versions.min(1),
          }),
        ),
      })
      .parse(body.patch);
    const parsed = applyPatch(
      before.state,
      patch as ReturnType<typeof workspacePatch>,
    );
    const state = { ...parsed, audit: before.state.audit };
    const result = await saveWorkspace(db, before.state, state, body.revision);
    await touchSession(user.id);
    return Response.json(result);
  } catch {
    return safeError();
  }
}
