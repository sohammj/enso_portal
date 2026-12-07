"use client";

import { useCallback, useEffect, useState } from "react";

type Source = "calendar" | "intake";
type SyncStatus = {
  sources: Record<
    Source,
    {
      configured: boolean;
      lastSuccessAt: string | null;
      lastErrorCode: string | null;
    }
  >;
  automatic: boolean;
};

const displayDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});
const syncError: Record<string, string> = {
  CALENDAR_IDENTITY_CHANGED:
    "An attendee changed on a booking with existing records. Verify that session's client link.",
  OVERLAP_REVIEW:
    "Some confirmed Google bookings overlap. Check availability before adding a manual session.",
  DURATION_INVALID:
    "One or more events outside the 60-minute appointment format were skipped.",
  INTAKE_REVIEW_NEEDED: "Some responses need attention in Intake review.",
  GOOGLE_FORM_MAPPING_INVALID:
    "The form mapping could not be identified. Check the intake form in Settings.",
  GOOGLE_OVERLAP_REVIEW:
    "Some appointments overlap. Check their times in Google Calendar or the portal.",
  GOOGLE_DURATION_REVIEW:
    "The calendar includes an event outside the 60-minute appointment format.",
  GOOGLE_AUTH_FAILED: "Google access needs reconnecting.",
  GOOGLE_FORMS_READ_FAILED:
    "The intake form could not be read. Check the form and Google permissions.",
  GOOGLE_CALENDAR_READ_FAILED:
    "The appointment calendar could not be read. Check the calendar and Google permissions.",
  SYNC_REQUIRES_REVIEW:
    "The last sync needs attention. Check connection and mapping settings.",
};

export default function GoogleConnections({
  production,
  busy,
  sync,
  openImport,
}: {
  production: boolean;
  busy: boolean;
  sync: (source: Source) => Promise<void>;
  openImport: () => void;
}) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/sync", { cache: "no-store" });
      if (!response.ok) throw Error("Sync status unavailable");
      setStatus(await response.json());
      setStatusError(false);
    } catch {
      setStatusError(true);
    }
  }, []);
  useEffect(() => {
    if (production && !busy) void loadStatus();
  }, [production, busy, loadStatus]);

  const items = [
    {
      source: "calendar",
      title: "Google Calendar",
      description:
        "Booked 60-minute sessions arrive confirmed in India time. Google changes and cancellations sync to the appointment log.",
    },
    {
      source: "intake",
      title: "Google intake form",
      description:
        "New responses can create a client or link to an existing profile. Unclear matches or incomplete answers appear for review.",
    },
  ] as const;

  return (
    <>
      <div className="split">
        {items.map(({ source, title, description }) => {
          const info = status?.sources?.[source];
          const label = !production
            ? "Fictional demo"
            : statusError
              ? "Status unavailable"
              : !info
                ? "Checking…"
                : !info.configured
                  ? "Setup needed"
                  : info.lastErrorCode
                    ? "Check connection"
                    : info.lastSuccessAt
                      ? "Connected"
                      : "Ready for first sync";
          return (
            <section className="card connection-card" key={source}>
              <div className="cardhead">
                <h2>{title}</h2>
                <span className="badge">{label}</span>
              </div>
              <p>{description}</p>
              {info?.lastSuccessAt && (
                <p className="subtle">
                  Last successful sync{" "}
                  {displayDate.format(new Date(info.lastSuccessAt))}
                </p>
              )}
              {info?.lastErrorCode && (
                <p className="error">
                  {syncError[info.lastErrorCode] ??
                    syncError.SYNC_REQUIRES_REVIEW}
                </p>
              )}
              <div className="toolbar">
                {(production || source === "calendar") && (
                  <button
                    className="btn secondary"
                    disabled={busy || (production && !info?.configured)}
                    onClick={() => void sync(source)}
                  >
                    {production ? "Sync now" : "Run fictional read sync"}
                  </button>
                )}
                {source === "intake" && (
                  <button className="btn secondary" onClick={openImport}>
                    Upload historical Google export
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <p className="subtle">
        {production
          ? status?.automatic
            ? "Automatic sync is configured for every 15 minutes. The last-success time shows whether the job has run."
            : "Automatic sync starts after an administrator connects Google and enables the scheduled job."
          : "The local demo uses fictional records. The practice owner connects the intake form and appointment calendar when setting up the hosted portal."}
      </p>
    </>
  );
}
