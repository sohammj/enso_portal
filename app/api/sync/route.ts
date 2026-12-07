import { readJson } from "@/lib/request";
import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
import { runSync, syncStatus } from "@/lib/integration-service";
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    const body = (await readJson(request, 10000)) as Record<string, unknown>;
    if (body.source !== "calendar" && body.source !== "intake")
      throw Error("Invalid source");
    const result = await runSync(db, body.source);
    await touchSession(user.id);
    return Response.json(result);
  } catch {
    return safeError();
  }
}

export async function GET() {
  try {
    const { db, user } = await authorize();
    const status = await syncStatus(db);
    await touchSession(user.id);
    return Response.json(status, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return safeError();
  }
}
