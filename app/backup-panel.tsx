"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine, FolderDown, RefreshCw } from "lucide-react";
import type { PortalState } from "@/lib/domain";
import { downloadDemoBackup, downloadPortalBackup } from "@/lib/backup-demo";

type DemoFile = {
  id: string;
  clientId: string;
  appointmentId?: string | null;
  createdAt?: string;
  name: string;
  size: number;
  url: string;
};
type Archive = {
  id: string;
  month: string;
  kind: "monthly" | "full";
  parts: number;
  size: number;
  createdAt: string;
};
type Download = { url: string; name: string };
type ArchiveRun = {
  month: string;
  status: "running" | "ready" | "failed";
  updated_at: string;
};
const monthFormatter = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeZone: "Asia/Kolkata",
});

export function RecordExport({
  production,
  state,
  attachments,
  clientId,
}: {
  production: boolean;
  state: PortalState;
  attachments: DemoFile[];
  clientId?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [downloads, setDownloads] = useState<Download[]>([]);

  async function exportRecords() {
    setBusy(true);
    setMessage("");
    setDownloads([]);
    try {
      if (production) {
        const links = await downloadPortalBackup(
          clientId ? "client" : "all",
          clientId,
        );
        setDownloads(links);
        setMessage(
          links.length
            ? "Download every ZIP part to keep the complete export. Links expire shortly."
            : "Your ZIP download has started.",
        );
      } else {
        await downloadDemoBackup(state, attachments, clientId);
        setMessage("Your fictional ZIP download has started.");
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not prepare the export. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="record-export">
      <button
        type="button"
        className={clientId ? "btn secondary" : "btn"}
        disabled={busy}
        onClick={() => void exportRecords()}
      >
        <ArrowDownToLine size={16} />
        {busy
          ? "Preparing files…"
          : clientId
            ? "Download client records"
            : "Download all records"}
      </button>
      {message && (
        <p className="subtle" role="status" style={{ margin: "8px 0 0" }}>
          {message}
        </p>
      )}
      {!!downloads.length && (
        <div className="toolbar" style={{ marginTop: 10 }}>
          {downloads.map(({ url, name }) => (
            <a
              key={url}
              className="btn secondary"
              href={url}
              rel="noreferrer"
              download={name}
            >
              {name}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export default function BackupPanel({
  production,
  state,
  attachments,
}: {
  production: boolean;
  state: PortalState;
  attachments: DemoFile[];
}) {
  const [archives, setArchives] = useState<Archive[]>([]);
  const [scheduled, setScheduled] = useState(false);
  const [latest, setLatest] = useState<ArchiveRun | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const refresh = useCallback(async () => {
    setStatus("loading");
    try {
      const response = await fetch("/api/backup", { cache: "no-store" });
      if (!response.ok) throw Error("Backup status unavailable");
      const result: {
        scheduled: boolean;
        backups: Archive[];
        latest: ArchiveRun | null;
      } = await response.json();
      setArchives(result.backups);
      setScheduled(result.scheduled);
      setLatest(result.latest);
      setStatus("ready");
    } catch {
      setStatus("failed");
    }
  }, []);
  useEffect(() => {
    if (production) void refresh();
  }, [production, refresh]);

  const months = [...new Set(archives.map((archive) => archive.month))]
    .sort()
    .reverse();
  return (
    <>
      <section className="card">
        <div className="cardhead">
          <div>
            <h2>Take a copy of your records</h2>
            <p className="subtle">
              The ZIP includes client details, appointments, intake responses,
              every note version, and original uploaded files, organised by
              client and session. Download an individual client from their
              profile.
            </p>
          </div>
          <FolderDown size={24} aria-hidden="true" />
        </div>
        <RecordExport
          production={production}
          state={state}
          attachments={attachments}
        />
      </section>
      <section className="card">
        <div className="cardhead">
          <div>
            <h2>Month-end backups</h2>
            <p className="subtle">
              Each completed month has an activity archive and a full snapshot.
              Encrypted archives are stored in separate storage owned by the
              practice and can be downloaded there independently.
            </p>
          </div>
          {production && (
            <button
              className="btn secondary"
              onClick={() => void refresh()}
              disabled={status === "loading"}
            >
              <RefreshCw size={16} />
              Refresh
            </button>
          )}
        </div>
        {!production ? (
          <div className="notice">
            Automatic backups run on the hosted portal after backup storage is
            connected. You can download the fictional records above now.
          </div>
        ) : status === "loading" ? (
          <p role="status">Checking backup storage…</p>
        ) : status === "failed" ? (
          <p className="error" role="status">
            Backup history could not be loaded. Refresh to retry.
          </p>
        ) : (
          <>
            <p className="subtle">
              {scheduled
                ? "Schedule configured. A listed archive confirms a completed copy."
                : "Automatic backup requires the owner’s separate storage and encryption key."}
            </p>
            {latest?.status === "failed" && (
              <p className="error" role="status">
                The {latest.month} backup did not complete. The daily job can
                retry. Existing completed archives are still available.
              </p>
            )}
            {latest?.status === "running" && (
              <p role="status">The {latest.month} backup is being prepared.</p>
            )}
            {!months.length && (
              <div className="empty">No completed backup archives yet.</div>
            )}
            <a
              className="btn secondary"
              style={{ marginBottom: 16 }}
              href="/enso-backup-unlock.html"
              download
            >
              Download offline backup unlock tool
            </a>
            {months.map((month) => {
              const items = archives.filter(
                (archive) => archive.month === month,
              );
              return (
                <div className="archive-month" key={month}>
                  <div>
                    <strong>
                      {monthFormatter.format(new Date(`${month}-15T00:00:00Z`))}
                    </strong>
                    <p className="subtle">
                      Saved {dateFormatter.format(new Date(items[0].createdAt))}
                    </p>
                  </div>
                  <div className="toolbar">
                    {items.flatMap((archive) =>
                      Array.from({ length: archive.parts || 1 }, (_, part) => (
                        <a
                          className="btn secondary"
                          key={`${archive.id}-${part}`}
                          href={`/api/backup?id=${encodeURIComponent(archive.id)}&part=${part + 1}`}
                          download
                        >
                          <ArrowDownToLine size={15} />
                          {archive.kind === "monthly"
                            ? "Month activity"
                            : "Full snapshot"}
                          {archive.parts > 1 ? ` · part ${part + 1}` : ""}
                        </a>
                      )),
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </section>
    </>
  );
}
