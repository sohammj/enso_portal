import { readJson } from "@/lib/request";
import { z } from "zod";
import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
import { loadWorkspace } from "@/lib/repository";
import { practiceReport } from "@/lib/reports";
import { safeCsv } from "@/lib/domain";
export async function POST(request: Request) {
  try {
    await sameOrigin();
    const { db, user } = await authorize();
    const body = (await readJson(request, 10000)) as Record<string, unknown>;
    let csv: string;
    let filename: string;
    if (body.type === "report") {
      const { from, to } = z
        .object({
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        })
        .parse(body);
      const start = Date.parse(`${from}T00:00:00+05:30`),
        end = Date.parse(`${to}T23:59:59.999+05:30`);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end)
        throw Error("Invalid dates");
      const { state } = await loadWorkspace(db);
      const report = practiceReport(state, from, to);
      const sessions = state.appointments.filter(
        (a) => Date.parse(a.start) >= start && Date.parse(a.start) <= end,
      );
      const registrations = state.clients.filter(
        (c) =>
          Date.parse(c.createdAt) >= start && Date.parse(c.createdAt) <= end,
      );
      csv = safeCsv([
        ["date_from", "date_to", "metric", "count"],
        [from, to, "total_clients", state.clients.length],
        [from, to, "new_registrations", registrations.length],
        [from, to, "new_clients_with_sessions", report.newClients],
        [from, to, "returning_clients_with_sessions", report.returningClients],
        ...report.monthly.flatMap((m) => [
          [from, to, `${m.month}_registrations`, m.registrations],
          [from, to, `${m.month}_sessions`, m.sessions],
        ]),
        ...["requested", "confirmed", "completed", "cancelled"].map(
          (status) => [
            from,
            to,
            `${status}_sessions`,
            sessions.filter((a) => a.status === status).length,
          ],
        ),
      ]);
      filename = "enso-practice-report.csv";
    } else if (body.type === "audit") {
      const { data, error } = await db
        .from("audit_log")
        .select("at,action,entity_id")
        .order("at", { ascending: false })
        .limit(10000);
      if (error) throw error;
      csv = safeCsv([
        ["timestamp", "action", "entity_id"],
        ...data.map((a) => [a.at, a.action, a.entity_id]),
      ]);
      filename = "enso-audit.csv";
    } else throw Error("Invalid export");
    const audited = await db.rpc("record_access", {
      access_action: "report_export",
      entity: body.type,
    });
    if (audited.error) throw audited.error;
    await touchSession(user.id);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return safeError();
  }
}
