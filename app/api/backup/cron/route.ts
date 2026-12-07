import { timingSafeEqual } from "node:crypto";
import { productionConfig, rateLimit } from "@/lib/server";
import { pruneManualExports, runMonthlyBackup } from "@/lib/backup-service";

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(`Bearer ${secret || ""}`);
  const supplied = Buffer.from(request.headers.get("authorization") || "");
  if (
    !secret ||
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  )
    return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    productionConfig();
    await rateLimit("monthly-backup", 4, 3600);
    const [backup, cleanup] = await Promise.allSettled([
      runMonthlyBackup(),
      pruneManualExports(),
    ]);
    if (backup.status === "rejected" || cleanup.status === "rejected")
      return Response.json(
        {
          error:
            "Backup or temporary export cleanup failed. Check backup status.",
        },
        { status: 503 },
      );
    return Response.json({
      ...backup.value,
      removedExpiredDownloads: cleanup.value,
    });
  } catch {
    return Response.json(
      { error: "Backup job is unavailable." },
      { status: 503 },
    );
  }
}
