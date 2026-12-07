import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { productionConfig, rateLimit } from "@/lib/server";
import { googleSourceConfigured, runSync } from "@/lib/integration-service";
export const maxDuration = 300;
export async function GET(request: Request) {
  const expected = `Bearer ${process.env.CRON_SECRET || ""}`;
  const actual = request.headers.get("authorization") || "";
  if (
    !process.env.CRON_SECRET ||
    Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  )
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    productionConfig();
    if (!process.env.INTEGRATION_SERVICE_ROLE_KEY)
      throw Error("Not configured");
    await rateLimit("automatic-sync", 8, 3600);
    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.INTEGRATION_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const sources = (["intake", "calendar"] as const).filter(
      googleSourceConfigured,
    );
    if (!sources.length) throw Error("No source configured");
    const results: Record<string, boolean> = {};
    for (const source of sources) {
      try {
        await runSync(db, source, true);
        results[source] = true;
      } catch {
        results[source] = false;
      }
    }
    const ok = Object.values(results).every(Boolean);
    return Response.json({ ok, sources: results }, { status: ok ? 200 : 503 });
  } catch {
    return Response.json(
      { error: "Sync did not complete. Review integration status." },
      { status: 503 },
    );
  }
}
