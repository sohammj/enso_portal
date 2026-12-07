"use client";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderDown,
  LayoutDashboard,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  Appointment,
  Client,
  Note,
  PortalState,
  Submission,
  clientSchema,
  appointmentSchema,
  conflict,
  intakeFields,
  intakeSchema,
  clientImportSchema,
  matches,
  safeCsv,
} from "@/lib/domain";
import { seed } from "@/lib/seed";
import { mergeIntakeSubmissions } from "@/lib/intake";
import Brand from "./brand";
import BackupPanel, { RecordExport } from "./backup-panel";
import GoogleConnections from "./google-connections";
import {
  Attachment,
  ATTACHMENT_ACCEPT,
  attachmentMime,
  MAX_ATTACHMENT_SIZE,
} from "@/lib/attachments";
import { practiceReport } from "@/lib/reports";
import { workspacePatch } from "@/lib/patch";
import {
  detectImportMapping,
  type DateOrder,
  ImportRow,
  parseFile,
  previewImport,
} from "@/lib/import";
const sections = [
  ["Overview", LayoutDashboard],
  ["Clients", Users],
  ["Appointments", CalendarDays],
  ["Intake & sync", FileText],
  ["Import records", Upload],
  ["Reports", Activity],
  ["Backups", FolderDown],
  ["Settings", Settings],
] as const;
const fmt = (
  date: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    ...options,
  }).format(new Date(date));
const sessionDate = (date: string) =>
  fmt(date, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const uid = () => crypto.randomUUID();
const initials = (name: string) =>
  name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("");
const Badge = ({ value }: { value: string }) => (
  <span className={`badge ${value}`}>{value}</span>
);
function download(name: string, body: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const els = ref.current?.querySelectorAll<HTMLElement>(
          'button,input,select,textarea,[tabindex="0"]',
        );
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [close]);
  return (
    <div className="modalbg">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        <div className="row spread" style={{ marginBottom: 24 }}>
          <h2>{title}</h2>
          <button
            className="textbutton"
            aria-label="Close dialog"
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export default function Portal({
  initial,
  initialRevision = 0,
  production = false,
  profileName = "Parul Hande",
}: {
  initial?: PortalState;
  initialRevision?: number;
  production?: boolean;
  profileName?: string;
}) {
  const [data, setData] = useState<PortalState>(() => initial || seed());
  const revision = useRef(initialRevision);
  const pending = useRef(false);
  const importing = useRef(false);
  const liveData = useRef(data);
  liveData.current = data;
  const [section, setSection] = useState("Overview");
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState("Overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modal, setModal] = useState<
    "client" | "appointment" | "note" | "intake" | null
  >(null);
  const [editSubmission, setEditSubmission] = useState<string | null>(null);
  const [editClient, setEditClient] = useState<Client | null>(null);
  const [editAppointment, setEditAppointment] = useState<Appointment | null>(
    null,
  );
  const [editNote, setEditNote] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [noteSessionId, setNoteSessionId] = useState<string | null>(null);
  const [documentSessionId, setDocumentSessionId] = useState("");
  const [toast, setToast] = useState("");
  const [locked, setLocked] = useState(false);
  const [calendarView, setCalendarView] = useState("List");
  const [calendarDate, setCalendarDate] = useState(
    production
      ? new Date(Date.now() + 19800000).toISOString().slice(0, 10)
      : "2026-12-07",
  );
  const [importMode, setImportMode] = useState<"intake" | "clients">("intake");
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ImportRow[]>([]);
  const [dateOrder, setDateOrder] = useState<DateOrder | undefined>();
  const [range, setRange] = useState(() => {
    const date = production
      ? new Date(Date.now() + 19800000)
      : new Date("2026-12-07T00:00:00Z");
    return {
      from: `${date.toISOString().slice(0, 7)}-01`,
      to: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
        .toISOString()
        .slice(0, 10),
    };
  });
  const [noteVersion, setNoteVersion] = useState<Record<string, number>>({});
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachmentLoad, setAttachmentLoad] = useState<{
    clientId: string;
    state: "loading" | "ready" | "error";
  } | null>(null);
  const [attachmentRefresh, setAttachmentRefresh] = useState(0);
  const [uploading, setUploading] = useState(false);
  const uploadInProgress = useRef(false);
  const [reviewChoice, setReviewChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!locked || !production) return;
    fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    }).finally(() => location.replace("/login"));
  }, [locked, production]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setLocked(true), 15 * 60 * 1000);
    };
    reset();
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, []);
  useEffect(() => {
    if (!production) return;
    let active = false;
    const mark = () => {
      active = true;
    };
    window.addEventListener("pointerdown", mark);
    window.addEventListener("keydown", mark);
    const timer = setInterval(async () => {
      if (!active || document.visibilityState !== "visible") return;
      active = false;
      try {
        const response = await fetch("/api/session", { method: "POST" });
        if (!response.ok) setLocked(true);
      } catch {
        notify(
          "Connection unavailable. Your changes are not saved until confirmed.",
        );
      }
    }, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("keydown", mark);
    };
  }, [production]);
  useEffect(() => {
    if (!production || !selected) return;
    const clientId = selected;
    const controller = new AbortController();
    setAttachmentLoad({ clientId, state: "loading" });
    fetch(`/api/attachments?clientId=${clientId}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error("Could not load attachments");
        return response.json() as Promise<Attachment[]>;
      })
      .then((rows) => {
        if (controller.signal.aborted) return;
        setAttachments((current) => {
          const byId = new Map(current.map((file) => [file.id, file]));
          for (const file of rows) byId.set(file.id, file);
          return [...byId.values()];
        });
        setAttachmentLoad({ clientId, state: "ready" });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setAttachmentLoad({ clientId, state: "error" });
      });
    return () => controller.abort();
  }, [production, selected, attachmentRefresh]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  function notify(message: string) {
    setToast(message);
  }
  async function change(
    action: string,
    entityId: string,
    mutate: (s: PortalState) => PortalState,
  ) {
    if (pending.current) {
      notify("Please wait for the previous change to finish");
      return false;
    }
    const next = {
      ...mutate(liveData.current),
      audit: [
        { id: uid(), at: new Date().toISOString(), action, entityId },
        ...liveData.current.audit,
      ],
    };
    if (!production) {
      liveData.current = next;
      setData(next);
      return true;
    }
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: revision.current,
          patch: workspacePatch(liveData.current, next),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Save failed");
      revision.current = result.revision;
      liveData.current = result.state;
      setData(result.state);
      notify("Saved securely");
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "Save failed");
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function navigate(name: string) {
    setSection(name);
    setSelected(null);
    setQuery("");
    setFilter("all");
  }
  function openClient(id: string) {
    setSelected(id);
    setSessionId(null);
    setDocumentSessionId("");
    setTab("Overview");
    setSection("Clients");
  }
  function openSession(appointment: Appointment) {
    if (!appointment.clientId) {
      setEditAppointment(appointment);
      setModal("appointment");
      return;
    }
    openClient(appointment.clientId);
    setSessionId(appointment.id);
    setTab("Sessions");
  }
  function openNote(note: Note | null, appointmentId: string | null = null) {
    setEditNote(note?.id ?? null);
    setNoteSessionId(appointmentId);
    setModal("note");
  }
  const client = data.clients.find((c) => c.id === selected);
  const clientAppointments = data.appointments
    .filter((appointment) => client && appointment.clientId === client.id)
    .sort((a, b) => b.start.localeCompare(a.start));
  const currentSession = clientAppointments.find(
    (appointment) => appointment.id === sessionId,
  );
  const clientNotes = data.notes
    .filter((note) => client && note.clientId === client.id)
    .sort((a, b) =>
      (b.versions.at(-1)?.createdAt ?? "").localeCompare(
        a.versions.at(-1)?.createdAt ?? "",
      ),
    );
  const clientAttachments = attachments
    .filter((file) => client && file.clientId === client.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const documentsState = !production
    ? "ready"
    : attachmentLoad?.clientId === client?.id
      ? (attachmentLoad?.state ?? "loading")
      : "loading";
  const now = production ? new Date().toISOString() : "2026-12-07T00:00:00Z";
  const upcoming = data.appointments
    .filter(
      (a) =>
        a.start >= now && a.status !== "cancelled" && a.status !== "completed",
    )
    .sort((a, b) => a.start.localeCompare(b.start));
  const visibleClients = data.clients.filter(
    (c) =>
      (filter === "all" || c.status === filter) &&
      `${c.name} ${c.code} ${c.email} ${c.mobile}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const monthKey = (date: string) =>
    fmt(date, { year: "numeric", month: "2-digit" });
  const referenceDate = production
    ? new Date().toISOString()
    : "2026-12-07T00:00:00Z";
  const newClients = data.clients.filter(
    (c) => monthKey(c.createdAt) === monthKey(referenceDate),
  ).length;
  const clientName = (id: string | null) =>
    data.clients.find((c) => c.id === id)?.name || "Needs client matching";
  const sessionRow = (a: Appointment) => (
    <div className="session" key={a.id}>
      <div className="time">
        {fmt(a.start, { hour: "numeric", minute: "2-digit" })}
        <small>{fmt(a.start)}</small>
      </div>
      <div className="initial">{initials(clientName(a.clientId))}</div>
      <div>
        <button
          className="textbutton"
          style={{ padding: 0, fontWeight: 600, color: "var(--ink)" }}
          onClick={() => a.clientId && openClient(a.clientId)}
        >
          {clientName(a.clientId)}
        </button>
        <p>{a.title} · 60 min</p>
        {a.identityReview && (
          <span className="badge review">Check attendee</span>
        )}
      </div>
      <div className="session-actions">
        <button
          className="textbutton"
          onClick={() => {
            setEditAppointment(a);
            setModal("appointment");
          }}
        >
          <Badge value={a.status} />
        </button>
        {a.clientId && (
          <button
            className="textbutton"
            onClick={() => openSession(a)}
            aria-label={`Notes and files for ${clientName(a.clientId)} on ${sessionDate(a.start)}`}
          >
            Notes &amp; files
          </button>
        )}
      </div>
    </div>
  );
  async function uploadAttachments(
    clientId: string,
    appointmentId: string | null,
    files: File[],
  ) {
    if (uploadInProgress.current || files.length === 0) return;
    uploadInProgress.current = true;
    setUploading(true);
    let uploaded = 0;
    const failures: string[] = [];
    try {
      for (const file of files) {
        try {
          const signature = new Uint8Array(
            await file.slice(0, 8).arrayBuffer(),
          );
          const detected = attachmentMime(signature);
          if (
            !detected ||
            (file.type && file.type !== detected) ||
            file.size > MAX_ATTACHMENT_SIZE
          ) {
            failures.push(`${file.name} (invalid type or over 3 MB)`);
            continue;
          }
          let attachment: Attachment;
          if (production) {
            const form = new FormData();
            form.set("clientId", clientId);
            if (appointmentId) form.set("appointmentId", appointmentId);
            form.set("file", file);
            const response = await fetch("/api/attachments", {
              method: "POST",
              body: form,
            });
            if (!response.ok) throw Error("Upload failed");
            attachment = (await response.json()) as Attachment;
          } else {
            attachment = {
              id: uid(),
              clientId,
              appointmentId,
              name: file.name,
              url: URL.createObjectURL(file),
              size: file.size,
              createdAt: new Date().toISOString(),
            };
          }
          setAttachments((current) => [...current, attachment]);
          uploaded += 1;
        } catch {
          failures.push(`${file.name} (upload could not be confirmed)`);
        }
      }
      if (!production && uploaded)
        await change("Demo documents added", clientId, (state) => state);
      const summary =
        uploaded === 1 ? "1 document saved." : `${uploaded} documents saved.`;
      notify(
        failures.length ? `${summary} Check ${failures.join(", ")}.` : summary,
      );
    } finally {
      setUploading(false);
      uploadInProgress.current = false;
    }
  }
  function documentInput(clientId: string, appointmentId: string | null) {
    return (
      <label className="upload session-upload">
        <FileText size={18} aria-hidden="true" />
        <span>
          {uploading ? "Saving documents…" : "Select documents to upload"}
        </span>
        <small>PDF, PNG or JPEG · up to 3 MB each</small>
        <input
          aria-label="Select documents to upload"
          type="file"
          accept={ATTACHMENT_ACCEPT}
          multiple
          disabled={uploading}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void uploadAttachments(clientId, appointmentId, files);
          }}
        />
      </label>
    );
  }
  function attachmentList(files: Attachment[], label: string) {
    if (documentsState === "loading")
      return <p role="status">Loading documents…</p>;
    return (
      <>
        {documentsState === "error" && (
          <p role="status">
            Documents could not be refreshed.{" "}
            <button
              className="textbutton"
              onClick={() => setAttachmentRefresh((value) => value + 1)}
            >
              Try again
            </button>
          </p>
        )}
        {files.length === 0 && documentsState === "ready" && (
          <p className="subtle">{label}</p>
        )}
        {files.map((file) => (
          <div className="settingsrow" key={file.id}>
            <div className="document-name">
              <strong>{file.name}</strong>
              <div className="subtle">
                {Math.ceil(file.size / 1024)} KB · Added {fmt(file.createdAt)}
              </div>
            </div>
            <div className="row">
              <a
                className="btn secondary"
                href={file.url}
                download={file.name}
                aria-label={`Download ${file.name}`}
              >
                Download
              </a>
              {!production && (
                <button
                  className="textbutton"
                  onClick={() => {
                    URL.revokeObjectURL(file.url);
                    setAttachments((current) =>
                      current.filter((item) => item.id !== file.id),
                    );
                    void change(
                      "Demo document removed",
                      file.clientId,
                      (state) => state,
                    );
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </>
    );
  }
  function noteCard(note: Note, nested = false) {
    const index = Math.min(
      noteVersion[note.id] ?? note.versions.length - 1,
      note.versions.length - 1,
    );
    const version = note.versions[index];
    if (!version) return null;
    return (
      <article className={nested ? "session-note" : "card"} key={note.id}>
        <div className="cardhead">
          <div>
            {!nested && (
              <h2>{note.appointmentId ? "Session note" : "Client note"}</h2>
            )}
            <span className="subtle">{sessionDate(version.createdAt)}</span>
          </div>
          <button className="btn secondary" onClick={() => openNote(note)}>
            Edit note
          </button>
        </div>
        <div className="note">{version.body}</div>
        {note.versions.length > 1 && (
          <div className="toolbar" style={{ marginTop: 20 }}>
            <select
              aria-label="Note version"
              value={index}
              onChange={(event) =>
                setNoteVersion((current) => ({
                  ...current,
                  [note.id]: Number(event.target.value),
                }))
              }
            >
              {note.versions.map((entry, i) => (
                <option key={i} value={i}>
                  Version {i + 1} · {sessionDate(entry.createdAt)}
                </option>
              ))}
            </select>
          </div>
        )}
      </article>
    );
  }
  async function productionExport(type: "report" | "audit") {
    setBusy(true);
    try {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, ...range }),
      });
      if (!res.ok) throw Error("Export failed");
      download(
        type === "audit" ? "enso-audit.csv" : "enso-practice-report.csv",
        await res.text(),
      );
      notify("Export completed and audited");
    } catch {
      notify("Export failed. Check your session.");
    } finally {
      setBusy(false);
    }
  }
  async function readImport(file: File) {
    setBusy(true);
    try {
      const rows = await parseFile(file);
      const map = detectImportMapping(rows);
      setRawRows(rows);
      setMapping(map);
      setDateOrder(undefined);
      setPreview(
        previewImport(rows, map, liveData.current.clients, importMode),
      );
      notify(
        rows.length
          ? `${rows.length} rows ready to preview`
          : "The file has no response rows",
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not read file");
    } finally {
      setBusy(false);
    }
  }
  async function commitImport() {
    const valid = preview.filter((r) => !r.errors.length);
    if (!valid.length || importing.current) return;
    importing.current = true;
    try {
      const identities = await Promise.all(
        valid.map(
          async (row) =>
            "import:" +
            Array.from(
              new Uint8Array(
                await crypto.subtle.digest(
                  "SHA-256",
                  new TextEncoder().encode(
                    JSON.stringify(
                      Object.fromEntries(
                        Object.entries(row.raw).sort(([a], [b]) =>
                          a.localeCompare(b),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
              .map((b) => b.toString(16).padStart(2, "0"))
              .join(""),
        ),
      );
      const staged: Submission[] = valid.map((row, index) => ({
        id: uid(),
        externalId: identities[index],
        raw: row.raw,
        mapped: row.mapped,
        mapping: { ...mapping },
        source: importMode === "clients" ? "client-import" : "intake",
        status: "review",
        clientId: null,
        receivedAt: row.receivedAt ?? new Date().toISOString(),
        responseTime: row.receivedAt ?? undefined,
      }));
      const batches: Submission[][] = [];
      let batch: Submission[] = [];
      let bytes = 0;
      for (const row of staged) {
        const size = new TextEncoder().encode(JSON.stringify(row)).length;
        if (batch.length && (batch.length >= 100 || bytes + size > 2000000)) {
          batches.push(batch);
          batch = [];
          bytes = 0;
        }
        batch.push(row);
        bytes += size;
      }
      if (batch.length) batches.push(batch);
      for (const rows of batches) {
        const saved = await change(
          "Historical records imported",
          "import",
          (state) => mergeIntakeSubmissions(state, rows, uid),
        );
        if (!saved) {
          notify(
            "Import stopped. Earlier batches may be staged; retrying this file is safe and idempotent.",
          );
          return;
        }
      }
      setPreview([]);
      setRawRows([]);
      navigate("Intake & sync");
      notify(
        "Import complete. Check Intake review for records that need attention.",
      );
    } finally {
      importing.current = false;
    }
  }
  async function matchSubmission(s: Submission) {
    const choice = reviewChoice[s.id];
    if (!choice) {
      notify("Select an existing client or create a new profile");
      return;
    }
    const parsed = (
      s.source === "client-import" ? clientImportSchema : intakeSchema
    ).safeParse(s.mapped);
    const existing = data.clients.find((item) => item.id === choice);
    const contact = clientImportSchema.safeParse(s.mapped);
    const partial =
      !parsed.success &&
      s.source === "intake" &&
      s.externalId.startsWith("import:") &&
      !!existing &&
      contact.success &&
      matches([existing], contact.data).length > 0;
    if ((!parsed.success && !partial) || (choice !== "new" && !existing)) {
      notify(
        "Check the details or select an existing client with a matching email or mobile number.",
      );
      return;
    }
    if (
      choice === "new" &&
      parsed.success &&
      matches(data.clients, parsed.data).length
    ) {
      notify("Possible duplicate found. Match an existing client instead.");
      return;
    }
    const newId = uid();
    const saved = await change("Intake reviewed", s.id, (state) => ({
      ...state,
      clients:
        choice === "new" && parsed.success
          ? [
              ...state.clients,
              {
                id: newId,
                code: `ENSO-${String(Math.max(0, ...state.clients.map((c) => Number(c.code.split("-")[1]))) + 1).padStart(4, "0")}`,
                name: parsed.data.name,
                email: parsed.data.email,
                mobile: parsed.data.mobile,
                age: parsed.data.age,
                gender: parsed.data.gender,
                emergencyContact: parsed.data.emergencyContact,
                status: "active",
                createdAt: new Date().toISOString(),
              },
            ]
          : state.clients,
      submissions: state.submissions.map((x) =>
        x.id === s.id
          ? {
              ...x,
              clientId: choice === "new" ? newId : choice,
              status: "matched",
              partialIntakeReviewed: partial ? true : undefined,
              error: undefined,
            }
          : x,
      ),
    }));
    if (!saved) return;
    notify(
      partial
        ? "Original linked with the missing answers left blank"
        : "Intake linked and original saved",
    );
  }
  async function syncGoogle(source: "calendar" | "intake") {
    if (production) {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      try {
        const response = await fetch("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source }),
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Sync failed");
        revision.current = result.revision;
        liveData.current = result.state;
        setData(result.state);
        const warningMessages: Record<string, string> = {
          CALENDAR_IDENTITY_CHANGED:
            "Calendar synced. Review the client link for bookings with changed attendee details.",
          OVERLAP_REVIEW: "Calendar synced. Some confirmed bookings overlap.",
          DURATION_INVALID:
            "Calendar synced. An event outside the 60-minute format was skipped.",
          INTAKE_REVIEW_NEEDED:
            "Google intake synced. Some responses need a match or missing details checked.",
        };
        notify(
          warningMessages[result.syncWarning] ??
            (source === "calendar"
              ? "Google Calendar synced"
              : "Google intake responses synced"),
        );
      } catch (e) {
        notify(e instanceof Error ? e.message : "Sync failed");
      } finally {
        pending.current = false;
        setBusy(false);
      }
      return;
    }
    if (source !== "calendar") return;
    const event: Appointment = {
      id: uid(),
      clientId: data.clients[1].id,
      start: "2026-12-08T10:30:00Z",
      end: "2026-12-08T11:30:00Z",
      status: "confirmed",
      source: "calendar",
      externalId: "fictional-calendar/event-1",
      title: "Individual therapy",
    };
    change("Calendar fixture read sync", "sync", (s) => {
      const existing = s.appointments.find(
        (a) => a.externalId === event.externalId && a.source === "calendar",
      );
      return {
        ...s,
        appointments: existing
          ? s.appointments.map((a) =>
              a.id === existing.id
                ? {
                    ...a,
                    start: event.start,
                    end: event.end,
                    status:
                      a.localCancellation || a.status === "completed"
                        ? a.status
                        : "confirmed",
                  }
                : a,
            )
          : [...s.appointments, event],
      };
    });
    notify("Fictional Calendar sync completed");
  }
  if (locked && production)
    return <main className="gate">Locking workspace…</main>;
  if (locked)
    return (
      <main className="gate">
        <Brand />
        <h1>Workspace locked</h1>
        <p>
          Demo locked after inactivity. All records are fictional and remain in
          memory only.
        </p>
        <button className="btn" onClick={() => setLocked(false)}>
          Reopen fictional demo
        </button>
      </main>
    );
  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand />
        <div className="eyebrow" style={{ marginBottom: -14 }}>
          Therapist workspace
        </div>
        <nav className="nav">
          {sections.map(([name, Icon]) => (
            <button
              key={name}
              className={section === name ? "active" : ""}
              onClick={() => navigate(name)}
            >
              <Icon size={17} />
              {name}
              {name === "Intake & sync" && (
                <span>
                  {data.submissions.filter((s) => s.status === "review").length}
                </span>
              )}
            </button>
          ))}
        </nav>
        <footer>
          <div className="row">
            <ShieldCheck size={16} />{" "}
            {production
              ? "Private therapist workspace"
              : "Local fictional demo"}
          </div>
          <div className="muted mini">
            {production
              ? "Production · Asia/Kolkata"
              : "Memory only · Asia/Kolkata"}
          </div>
          <button className="textbutton" onClick={() => setLocked(true)}>
            Lock workspace
          </button>
        </footer>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span>
            Workspace <span style={{ margin: "0 12px" }}>/</span>
            <strong>{section}</strong>
          </span>
          <div className="row">
            <span>
              {production
                ? fmt(new Date().toISOString(), {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })
                : "Monday, 7 December 2026 · demo date"}
            </span>
            <span className="avatar">{initials(profileName)}</span>
          </div>
        </header>
        <div className="demo">
          {production
            ? "PRIVATE WORKSPACE · Therapist access · Asia/Kolkata"
            : "DEMO ENVIRONMENT · Fictional records only · Changes reset on reload · Never enter real client information"}
        </div>
        <main className="content">
          <div className="heading">
            <div>
              <div className="eyebrow">
                {selected
                  ? "Client workspace"
                  : section === "Overview"
                    ? "A little clarity for your day"
                    : "Enso mind matters"}
              </div>
              <h1>
                {client
                  ? client.name
                  : section === "Overview"
                    ? `Good morning, ${profileName.split(" ")[0]}.`
                    : section}
              </h1>
              <p style={{ marginBottom: 0 }}>
                {section === "Overview"
                  ? "Here’s what’s happening in your practice today."
                  : selected
                    ? "A thoughtful space for the complete client journey."
                    : section === "Appointments"
                      ? "60-minute sessions · Asia/Kolkata (UTC +05:30)"
                      : section === "Intake & sync"
                        ? "Review every new intake and keep each connection clear."
                        : section === "Import records"
                          ? "Preview, validate and review before anything becomes a client record."
                          : section === "Reports"
                            ? "A clear view of your practice, within the dates you choose."
                            : "Your private practice, organised with care."}
              </p>
            </div>
            <div className="row">
              {selected ? (
                <button
                  className="btn secondary"
                  onClick={() => setSelected(null)}
                >
                  <ArrowLeft size={14} />
                  All clients
                </button>
              ) : ["Overview", "Appointments"].includes(section) ? (
                <button
                  className="btn"
                  onClick={() => {
                    setEditAppointment(null);
                    setModal("appointment");
                  }}
                >
                  <Plus size={15} />
                  New appointment
                </button>
              ) : section === "Clients" ? (
                <button
                  className="btn"
                  onClick={() => {
                    setEditClient(null);
                    setModal("client");
                  }}
                >
                  <Plus size={15} />
                  Add client
                </button>
              ) : null}
            </div>
          </div>
          {section === "Overview" && (
            <>
              <div className="stats">
                {[
                  [
                    "Total clients",
                    data.clients.length,
                    `${data.clients.filter((c) => c.status === "active").length} active · ${data.clients.filter((c) => c.status !== "active").length} inactive / archived`,
                  ],
                  [
                    "Upcoming sessions",
                    upcoming.length,
                    "Confirmed and requested sessions",
                  ],
                  [
                    "Manual requests",
                    data.appointments.filter((a) => a.status === "requested")
                      .length,
                    "For appointments entered as requests",
                  ],
                  [
                    "Sessions completed",
                    data.appointments.filter(
                      (a) =>
                        a.status === "completed" &&
                        monthKey(a.start) === monthKey(referenceDate),
                    ).length,
                    fmt(referenceDate, { month: "long", year: "numeric" }),
                  ],
                ].map(([label, value, sub]) => (
                  <div className="stat" key={label}>
                    <label>{label}</label>
                    <strong>{value}</strong>
                    <small>{sub}</small>
                  </div>
                ))}
              </div>
              <div className="grid">
                <div>
                  <section className="card">
                    <div className="cardhead">
                      <div>
                        <h2>Upcoming sessions</h2>
                        <span className="subtle">
                          Make space for what matters.
                        </span>
                      </div>
                      <button
                        className="textbutton"
                        onClick={() => navigate("Appointments")}
                      >
                        View calendar ↗
                      </button>
                    </div>
                    {upcoming.slice(0, 4).map(sessionRow)}
                    {!upcoming.length && (
                      <div className="empty">No upcoming sessions</div>
                    )}
                  </section>
                  <section className="card chartpad">
                    <div className="cardhead">
                      <div>
                        <h2>Your practice at a glance</h2>
                        <span className="subtle">
                          {production
                            ? "Sessions by month"
                            : "Sessions by month · fictional sample"}
                        </span>
                      </div>
                      <span className="badge">Last 6 months</span>
                    </div>
                    <div className="bars">
                      {Array.from({ length: 6 }, (_, i) => {
                        const ref = new Date(referenceDate);
                        const point = new Date(
                          Date.UTC(
                            ref.getUTCFullYear(),
                            ref.getUTCMonth() - 5 + i,
                            15,
                          ),
                        );
                        const month = fmt(point.toISOString(), {
                          month: "short",
                        });
                        const count = data.appointments.filter(
                          (a) =>
                            monthKey(a.start) ===
                              monthKey(point.toISOString()) &&
                            a.status !== "cancelled",
                        ).length;
                        return (
                          <div
                            key={month}
                            className="bar"
                            style={{ height: Math.max(4, count * 14) }}
                            title={`${month}: ${count} sessions`}
                          >
                            <span>
                              {month} · {count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>
                <div>
                  <section className="card welcome">
                    <div className="eyebrow">A gentle reminder</div>
                    <h2 style={{ maxWidth: 190, lineHeight: 1.4 }}>
                      Care begins with
                      <br />a little space.
                    </h2>
                    <p>
                      Take a moment between sessions to pause, reflect, and
                      reset.
                    </p>
                    <span className="subtle">
                      Your workspace is ready.
                      <br />
                      {newClients} new client registrations this month.
                    </span>
                  </section>
                  <section className="card">
                    <div className="cardhead">
                      <h2>Intake to review</h2>
                      <Badge
                        value={`${data.submissions.filter((s) => s.status === "review").length} new`}
                      />
                    </div>
                    {data.submissions
                      .filter((s) => s.status === "review")
                      .slice(0, 3)
                      .map((s) => (
                        <div className="activity" key={s.id}>
                          {s.mapped.name || "Unmapped submission"}
                          <small>{fmt(s.receivedAt)} · awaiting matching</small>
                        </div>
                      ))}
                    <button
                      className="textbutton"
                      style={{ marginTop: 15 }}
                      onClick={() => navigate("Intake & sync")}
                    >
                      Review submissions →
                    </button>
                  </section>
                  <section className="card">
                    <h2>Recent activity</h2>
                    {data.audit.slice(0, 4).map((a) => (
                      <div className="activity" key={a.id}>
                        {a.action}
                        <small>
                          {fmt(a.at, {
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </small>
                      </div>
                    ))}
                  </section>
                </div>
              </div>
            </>
          )}
          {section === "Clients" && !selected && (
            <section className="card">
              <div className="toolbar">
                <input
                  type="search"
                  aria-label="Search clients"
                  placeholder="Search name, ID, email or mobile…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select
                  aria-label="Client status filter"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  {["active", "inactive", "archived"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <span
                  className="subtle"
                  style={{ alignSelf: "center", marginLeft: "auto" }}
                >
                  {visibleClients.length} clients
                </span>
              </div>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Client ID</th>
                      <th>Contact</th>
                      <th>Status</th>
                      <th>Registered</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleClients.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <button
                            className="row"
                            onClick={() => openClient(c.id)}
                          >
                            <span className="initial">{initials(c.name)}</span>
                            <b>{c.name}</b>
                          </button>
                        </td>
                        <td>{c.code}</td>
                        <td>
                          {c.email}
                          <div className="subtle" style={{ marginTop: 5 }}>
                            {c.mobile}
                          </div>
                        </td>
                        <td>
                          <Badge value={c.status} />
                        </td>
                        <td>{fmt(c.createdAt)}</td>
                        <td>
                          <button
                            aria-label={`Open ${c.name}`}
                            onClick={() => openClient(c.id)}
                          >
                            <ArrowUpRight size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!visibleClients.length && (
                <div className="empty">No clients match your search.</div>
              )}
            </section>
          )}
          {client && (
            <>
              <div className="card">
                <div className="profiletop">
                  <div className="initial">{initials(client.name)}</div>
                  <div>
                    <h2>{client.name}</h2>
                    <span className="subtle">
                      {client.code} · Registered {fmt(client.createdAt)}
                    </span>
                  </div>
                  <div style={{ marginLeft: "auto" }}>
                    <Badge value={client.status} />
                  </div>
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setEditClient(client);
                      setModal("client");
                    }}
                  >
                    Edit profile
                  </button>
                  <RecordExport
                    key={client.id}
                    production={production}
                    state={data}
                    attachments={attachments}
                    clientId={client.id}
                  />
                </div>
              </div>
              <div className="tabs">
                {[
                  "Overview",
                  "Intake",
                  "Sessions",
                  "Notes",
                  "Documents",
                  "Timeline",
                ].map((t) => (
                  <button
                    className={tab === t ? "active" : ""}
                    key={t}
                    onClick={() => setTab(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {tab === "Overview" && (
                <div className="grid">
                  <section className="card">
                    <h2>Personal information</h2>
                    <dl className="kv" style={{ marginTop: 26 }}>
                      {[
                        ["Email", client.email],
                        ["Mobile", client.mobile],
                        ["Age", client.age],
                        ["Gender", client.gender],
                        ["Emergency contact", client.emergencyContact],
                        ["Status", client.status],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v || "Not provided"}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                  <section className="card">
                    <h2>Client journey</h2>
                    <div className="activity">
                      {
                        data.appointments.filter(
                          (a) => a.clientId === client.id,
                        ).length
                      }{" "}
                      appointments
                    </div>
                    <div className="activity">
                      {
                        data.notes.filter((n) => n.clientId === client.id)
                          .length
                      }{" "}
                      clinical notes
                    </div>
                    <div className="activity">
                      {
                        data.submissions.filter((s) => s.clientId === client.id)
                          .length
                      }{" "}
                      intake submissions
                    </div>
                    <button
                      className="textbutton"
                      onClick={() => setTab("Timeline")}
                    >
                      View chronological history →
                    </button>
                    {production && client.status === "archived" && (
                      <button
                        className="btn danger"
                        style={{ marginTop: 20 }}
                        onClick={async () => {
                          const confirmation = window.prompt(
                            `Permanent deletion is allowed only after the configured retention period. Type ${client.code} to request deletion of this archived profile and its private files.`,
                          );
                          if (confirmation !== client.code) return;
                          setBusy(true);
                          try {
                            const res = await fetch("/api/retention", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                clientId: client.id,
                                confirmation,
                              }),
                            });
                            if (!res.ok) throw Error();
                            location.reload();
                          } catch {
                            notify(
                              "Deletion did not complete. Check the retention period, future appointments or pending file deletion. Retry is safe.",
                            );
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Delete after retention review
                      </button>
                    )}
                  </section>
                </div>
              )}
              {tab === "Intake" && (
                <>
                  {data.submissions
                    .filter((s) => s.clientId === client.id)
                    .map((s) => (
                      <section className="card" key={s.id}>
                        <h2>Intake · {fmt(s.receivedAt)}</h2>
                        <dl className="kv">
                          {Object.entries(s.mapped).map(([key, value]) => (
                            <div key={key}>
                              <dt>{key}</dt>
                              <dd>
                                {Array.isArray(value)
                                  ? value.join(", ")
                                  : String(value)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <details>
                          <summary>Original submission (preserved)</summary>
                          <pre>{JSON.stringify(s.raw, null, 2)}</pre>
                        </details>
                      </section>
                    ))}
                  {!data.submissions.some((s) => s.clientId === client.id) && (
                    <div className="card empty">
                      No matched intake submissions yet.
                    </div>
                  )}
                </>
              )}
              {tab === "Sessions" &&
                (currentSession ? (
                  <section
                    className="card session-detail"
                    aria-label="Session records"
                  >
                    <div className="cardhead">
                      <button
                        className="textbutton"
                        onClick={() => setSessionId(null)}
                      >
                        <ArrowLeft size={14} /> All sessions
                      </button>
                      <button
                        className="btn secondary"
                        onClick={() => {
                          setEditAppointment(currentSession);
                          setModal("appointment");
                        }}
                      >
                        Edit appointment
                      </button>
                    </div>
                    <div className="cardhead">
                      <div>
                        <h2>{sessionDate(currentSession.start)}</h2>
                        <p>{currentSession.title}</p>
                      </div>
                      <Badge value={currentSession.status} />
                    </div>
                    {currentSession.identityReview && (
                      <p className="notice">
                        The Google attendee changed. Existing records are still
                        filed under this client. Check the booking in Google
                        before adding records.
                      </p>
                    )}
                    <section className="session-record-section">
                      <div className="cardhead">
                        <h3>Session notes</h3>
                        <button
                          className="btn"
                          onClick={() => openNote(null, currentSession.id)}
                        >
                          <Plus size={14} /> Add session note
                        </button>
                      </div>
                      {clientNotes
                        .filter(
                          (note) => note.appointmentId === currentSession.id,
                        )
                        .map((note) => noteCard(note, true))}
                      {!clientNotes.some(
                        (note) => note.appointmentId === currentSession.id,
                      ) && (
                        <p className="subtle">No notes for this session yet.</p>
                      )}
                    </section>
                    <section className="session-record-section">
                      <h3>Session documents</h3>
                      {documentInput(client.id, currentSession.id)}
                      {attachmentList(
                        clientAttachments.filter(
                          (attachment) =>
                            attachment.appointmentId === currentSession.id,
                        ),
                        "No documents for this session yet.",
                      )}
                    </section>
                  </section>
                ) : (
                  <section className="card">
                    <div className="cardhead">
                      <h2>Appointments</h2>
                      <button
                        className="btn"
                        onClick={() => {
                          setEditAppointment(null);
                          setModal("appointment");
                        }}
                      >
                        <Plus size={14} /> New session
                      </button>
                    </div>
                    {clientAppointments.map(sessionRow)}
                    {!clientAppointments.length && (
                      <p className="subtle">No sessions for this client yet.</p>
                    )}
                  </section>
                ))}
              {tab === "Notes" && (
                <>
                  <div className="row spread" style={{ marginBottom: 20 }}>
                    <p>Client notes and notes from every session.</p>
                    <button className="btn" onClick={() => openNote(null)}>
                      <Plus size={14} /> Add note
                    </button>
                  </div>
                  <h2>Client notes</h2>
                  {clientNotes
                    .filter((note) => !note.appointmentId)
                    .map((note) => noteCard(note))}
                  {!clientNotes.some((note) => !note.appointmentId) && (
                    <p className="subtle">No client-level notes yet.</p>
                  )}
                  <h2>Notes by session</h2>
                  {clientAppointments.map((appointment) => {
                    const notes = clientNotes.filter(
                      (note) => note.appointmentId === appointment.id,
                    );
                    if (!notes.length) return null;
                    return (
                      <section className="card" key={appointment.id}>
                        <div className="cardhead">
                          <h3>{sessionDate(appointment.start)}</h3>
                          <button
                            className="textbutton"
                            onClick={() => openSession(appointment)}
                          >
                            Open session
                          </button>
                        </div>
                        {notes.map((note) => noteCard(note, true))}
                      </section>
                    );
                  })}
                  {!clientNotes.some((note) => note.appointmentId) && (
                    <p className="subtle">No session notes yet.</p>
                  )}
                </>
              )}
              {tab === "Documents" && (
                <section className="card">
                  <h2>All client documents</h2>
                  <label className="field document-destination">
                    Save documents under
                    <select
                      value={documentSessionId}
                      disabled={uploading}
                      onChange={(e) => setDocumentSessionId(e.target.value)}
                    >
                      <option value="">Client only</option>
                      {clientAppointments.map((appointment) => (
                        <option value={appointment.id} key={appointment.id}>
                          {sessionDate(appointment.start)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {documentInput(client.id, documentSessionId || null)}
                  <section className="session-record-section">
                    <h3>Client documents</h3>
                    {attachmentList(
                      clientAttachments.filter((file) => !file.appointmentId),
                      "No client-level documents yet.",
                    )}
                  </section>
                  <section className="session-record-section">
                    <h3>Documents by session</h3>
                    {clientAppointments.map((appointment) => {
                      const files = clientAttachments.filter(
                        (file) => file.appointmentId === appointment.id,
                      );
                      if (!files.length) return null;
                      return (
                        <div
                          className="session-document-group"
                          key={appointment.id}
                        >
                          <div className="cardhead">
                            <strong>{sessionDate(appointment.start)}</strong>
                            <button
                              className="textbutton"
                              onClick={() => openSession(appointment)}
                            >
                              Open session
                            </button>
                          </div>
                          {attachmentList(files, "")}
                        </div>
                      );
                    })}
                    {!clientAttachments.some((file) => file.appointmentId) &&
                      documentsState === "ready" && (
                        <p className="subtle">No session documents yet.</p>
                      )}
                  </section>
                </section>
              )}
              {tab === "Timeline" && (
                <section className="card">
                  <h2>Chronological activity</h2>
                  {[
                    { at: client.createdAt, title: "Client registered" },
                    ...data.appointments
                      .filter((a) => a.clientId === client.id)
                      .map((a) => ({
                        at: a.start,
                        title: `Session · ${a.status}`,
                      })),
                    ...data.submissions
                      .filter((s) => s.clientId === client.id)
                      .map((s) => ({
                        at: s.receivedAt,
                        title: "Intake received",
                      })),
                    ...data.notes
                      .filter((n) => n.clientId === client.id)
                      .flatMap((n) =>
                        n.versions.map((v, i) => ({
                          at: v.createdAt,
                          title: `Clinical note · version ${i + 1}`,
                        })),
                      ),
                    ...data.audit
                      .filter((a) => a.entityId === client.id)
                      .map((a) => ({ at: a.at, title: a.action })),
                  ]
                    .sort((a, b) => b.at.localeCompare(a.at))
                    .map((a, i) => (
                      <div className="activity" key={i}>
                        {a.title}
                        <small>
                          {fmt(a.at, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </small>
                      </div>
                    ))}
                </section>
              )}
            </>
          )}
          {section === "Appointments" && (
            <>
              <div className="toolbar">
                <div className="tabs" style={{ margin: 0 }}>
                  {["List", "Day", "Week", "Month"].map((v) => (
                    <button
                      className={calendarView === v ? "active" : ""}
                      key={v}
                      onClick={() => setCalendarView(v)}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                <input
                  type="date"
                  aria-label="Calendar date"
                  value={calendarDate}
                  onChange={(e) => setCalendarDate(e.target.value)}
                />
                <select
                  aria-label="Appointment status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  {["requested", "confirmed", "completed", "cancelled"].map(
                    (s) => (
                      <option key={s}>{s}</option>
                    ),
                  )}
                </select>
              </div>
              {calendarView === "List" ? (
                <section className="card">
                  {data.appointments
                    .filter((a) => filter === "all" || a.status === filter)
                    .sort((a, b) => a.start.localeCompare(b.start))
                    .map(sessionRow)}
                </section>
              ) : (
                <div className="week">
                  {Array.from(
                    {
                      length:
                        calendarView === "Day"
                          ? 1
                          : calendarView === "Week"
                            ? 7
                            : new Date(
                                Number(calendarDate.slice(0, 4)),
                                Number(calendarDate.slice(5, 7)),
                                0,
                              ).getDate(),
                    },
                    (_, i) => {
                      const start = new Date(`${calendarDate}T00:00:00+05:30`);
                      if (calendarView === "Month")
                        start.setUTCDate(
                          start.getUTCDate() -
                            Number(calendarDate.slice(8)) +
                            1,
                        );
                      start.setUTCDate(start.getUTCDate() + i);
                      const date = fmt(start.toISOString(), {
                        day: "numeric",
                        month: "short",
                        weekday: "short",
                      });
                      const sessions = data.appointments.filter(
                        (a) =>
                          fmt(a.start) === fmt(start.toISOString()) &&
                          (filter === "all" || a.status === filter),
                      );
                      return (
                        <div className="day" key={i}>
                          <b>{date}</b>
                          {sessions.map((a) => (
                            <button key={a.id} onClick={() => openSession(a)}>
                              {fmt(a.start, {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                              <br />
                              {clientName(a.clientId)}
                              <br />
                              {a.status}
                            </button>
                          ))}
                        </div>
                      );
                    },
                  )}
                </div>
              )}
              <p className="subtle" style={{ marginTop: 20 }}>
                Google bookings arrive confirmed. Open Notes &amp; files to save
                records for a session. For changes to the booked time, use
                Google Calendar.
              </p>
            </>
          )}
          {section === "Intake & sync" && (
            <>
              <GoogleConnections
                production={production}
                busy={busy}
                sync={syncGoogle}
                openImport={() => navigate("Import records")}
              />
              <div className="cardhead">
                <div>
                  <h2>Intake review</h2>
                  <p className="subtle">
                    Check a response here when contact details disagree, the
                    client is archived, or required answers are missing. This
                    queue is for intake responses.
                  </p>
                </div>
              </div>
              <div className="toolbar">
                <select
                  aria-label="Submission status"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All submissions</option>
                  <option value="review">Needs review</option>
                  <option value="matched">Matched</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              {data.submissions
                .filter((s) => filter === "all" || s.status === filter)
                .map((s) => (
                  <section className="card" key={s.id}>
                    <div className="cardhead">
                      <div>
                        <h2>{s.mapped.name || "Unmapped intake"}</h2>
                        <span className="subtle">
                          Received {fmt(s.receivedAt)} · {s.source} · original
                          response retained
                        </span>
                      </div>
                      <Badge value={s.status} />
                    </div>
                    <p>
                      {s.mapped.email} · {s.mapped.mobile}
                    </p>
                    <details>
                      <summary>Mapped intake fields</summary>
                      <dl className="kv">
                        {Object.entries(s.mapped).map(([k, v]) => (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd>
                              {Array.isArray(v) ? v.join(", ") : String(v)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                    <details style={{ marginTop: 12 }}>
                      <summary>Original form response</summary>
                      <pre>{JSON.stringify(s.raw, null, 2)}</pre>
                    </details>
                    {s.status === "review" && (
                      <>
                        <div className="notice" style={{ marginTop: 20 }}>
                          {s.error === "INTAKE_VALIDATION_REQUIRED"
                            ? "Some answers are missing or invalid. Check the original and correct available details."
                            : s.error === "ARCHIVED_CLIENT_MATCH"
                              ? "These details match an archived client. Confirm the identity before linking."
                              : "Confirm the client's identity before linking the response."}
                          {s.error === "INTAKE_VALIDATION_REQUIRED" &&
                            s.externalId.startsWith("import:") &&
                            " If this is an older record, you can link it to a verified existing client and leave missing answers blank."}
                        </div>
                        <div className="toolbar">
                          <select
                            aria-label="Match submission to client"
                            value={reviewChoice[s.id] || ""}
                            onChange={(e) =>
                              setReviewChoice({
                                ...reviewChoice,
                                [s.id]: e.target.value,
                              })
                            }
                          >
                            <option value="">Select a match…</option>
                            <option value="new">
                              Create new client after review
                            </option>
                            {data.clients.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.code} · {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            className="btn secondary"
                            onClick={() => {
                              setEditSubmission(s.id);
                              setModal("intake");
                            }}
                          >
                            Correct field mapping
                          </button>
                          <button
                            className="btn"
                            disabled={busy}
                            onClick={() => matchSubmission(s)}
                          >
                            <Check size={14} />
                            Link or create client
                          </button>
                          <button
                            className="btn secondary"
                            onClick={async () => {
                              const saved = await change(
                                "Intake rejected",
                                s.id,
                                (state) => ({
                                  ...state,
                                  submissions: state.submissions.map((x) =>
                                    x.id === s.id
                                      ? { ...x, status: "rejected" }
                                      : x,
                                  ),
                                }),
                              );
                              if (!saved) return;
                              notify("Submission rejected; original retained");
                            }}
                          >
                            Reject
                          </button>
                        </div>
                      </>
                    )}
                    {s.clientId && (
                      <button
                        className="textbutton"
                        onClick={() => openClient(s.clientId!)}
                      >
                        Open {clientName(s.clientId)} →
                      </button>
                    )}
                  </section>
                ))}
            </>
          )}
          {section === "Import records" && (
            <>
              <div className="notice">
                Google Forms → Responses → More → Download responses (.csv).
                Upload that file here. You can also upload an XLSX export from
                Google Sheets.
              </div>
              <section className="card">
                <div className="cardhead">
                  <div>
                    <h2>Bring your records together</h2>
                    <label className="field" style={{ marginTop: 16 }}>
                      Import type
                      <select
                        aria-label="Import type"
                        value={importMode}
                        onChange={(e) => {
                          setImportMode(e.target.value as "intake" | "clients");
                          setRawRows([]);
                          setPreview([]);
                        }}
                      >
                        <option value="intake">
                          Complete intake / Google Forms responses
                        </option>
                        <option value="clients">
                          Client directory (name, age, email, mobile)
                        </option>
                      </select>
                    </label>
                    <p className="subtle">
                      CSV / XLSX · maximum 5 MB, 2,000 rows · first worksheet
                    </p>
                  </div>
                  <button
                    className="btn secondary"
                    onClick={() =>
                      download(
                        "enso-intake-template.csv",
                        safeCsv([
                          importMode === "clients"
                            ? [
                                "name",
                                "age",
                                "email",
                                "mobile",
                                "gender",
                                "emergencyContact",
                              ]
                            : intakeFields,
                        ]),
                      )
                    }
                  >
                    <ArrowDownToLine size={14} />
                    Template
                  </button>
                </div>
                <label className="upload" style={{ display: "block" }}>
                  <Upload size={25} style={{ margin: "0 auto 12px" }} />
                  <h3>
                    {production
                      ? "Choose an export to preview"
                      : "Choose a fictional export to preview"}
                  </h3>
                  <p className="subtle">
                    {production
                      ? "Recognised Google columns are mapped automatically. Check the preview, then import."
                      : "Choose a fictional file to see the detected columns and import preview."}
                  </p>
                  <input
                    type="file"
                    accept=".csv,.xlsx"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void readImport(f);
                    }}
                  />
                </label>
              </section>
              {rawRows.length > 0 && (
                <section className="card">
                  <details>
                    <summary>Edit detected columns and date format</summary>
                    <p className="subtle">
                      Original columns are kept with each imported row.
                    </p>
                    <label className="field" style={{ marginBottom: 16 }}>
                      Ambiguous slash dates
                      <select
                        value={dateOrder ?? ""}
                        onChange={(event) => {
                          const value = (event.target.value || undefined) as
                            DateOrder | undefined;
                          setDateOrder(value);
                          setPreview(
                            previewImport(
                              rawRows,
                              mapping,
                              liveData.current.clients,
                              importMode,
                              value,
                            ),
                          );
                        }}
                      >
                        <option value="">Auto-detect when unambiguous</option>
                        <option value="DMY">Day / month / year</option>
                        <option value="MDY">Month / day / year</option>
                      </select>
                    </label>
                    <div className="fields">
                      {Object.keys(rawRows[0]).map((col) => (
                        <label className="field" key={col}>
                          {col}
                          <select
                            value={mapping[col] || ""}
                            onChange={(e) => {
                              const next = {
                                ...mapping,
                                [col]: e.target.value,
                              };
                              setMapping(next);
                              const destinations =
                                Object.values(next).filter(Boolean);
                              if (
                                new Set(destinations).size !==
                                destinations.length
                              ) {
                                setPreview([]);
                                notify(
                                  "Each destination field can be mapped only once",
                                );
                              } else {
                                setPreview(
                                  previewImport(
                                    rawRows,
                                    next,
                                    liveData.current.clients,
                                    importMode,
                                    dateOrder,
                                  ),
                                );
                              }
                            }}
                          >
                            <option value="">Keep original only</option>
                            {intakeFields.map((field) => (
                              <option key={field}>{field}</option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </details>
                </section>
              )}
              {preview.length > 0 && (
                <section className="card">
                  <div className="cardhead">
                    <div>
                      <h2>Preview before import</h2>
                      <p>
                        {preview.filter((r) => !r.errors.length).length} ready
                        to import ·{" "}
                        {preview.filter((r) => r.errors.length).length} blocked
                      </p>
                    </div>
                    <button
                      className="btn secondary"
                      onClick={() =>
                        download(
                          "enso-import-errors.csv",
                          safeCsv([
                            ["line", "errors", "warnings"],
                            ...preview
                              .filter(
                                (r) => r.errors.length || r.warnings.length,
                              )
                              .map((r) => [
                                r.line,
                                r.errors.join(" / "),
                                r.warnings.join(" / "),
                              ]),
                          ]),
                        )
                      }
                    >
                      Download error report
                    </button>
                  </div>
                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Name</th>
                          <th>Email</th>
                          <th>Check</th>
                          <th>Original date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.map((r) => (
                          <tr key={r.line}>
                            <td>{r.line}</td>
                            <td>{r.mapped.name}</td>
                            <td>{r.mapped.email}</td>
                            <td>
                              {r.errors.length ? (
                                <span className="error">
                                  {r.errors.join("; ")}
                                </span>
                              ) : r.warnings.length ? (
                                <span>{r.warnings.join(" / ")}</span>
                              ) : (
                                <Badge value="ready" />
                              )}
                            </td>
                            <td>
                              {r.receivedAt
                                ? sessionDate(r.receivedAt)
                                : "See source row"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    className="btn"
                    style={{ marginTop: 22 }}
                    disabled={busy || !preview.some((r) => !r.errors.length)}
                    onClick={commitImport}
                  >
                    Import ready rows
                  </button>
                </section>
              )}
            </>
          )}
          {section === "Reports" && (
            <>
              <div className="toolbar">
                <label className="field">
                  From
                  <input
                    type="date"
                    value={range.from}
                    onChange={(e) =>
                      setRange({ ...range, from: e.target.value })
                    }
                  />
                </label>
                <label className="field">
                  To
                  <input
                    type="date"
                    value={range.to}
                    onChange={(e) => setRange({ ...range, to: e.target.value })}
                  />
                </label>
                <button
                  className="btn secondary"
                  style={{ alignSelf: "end" }}
                  disabled={!range.from || !range.to || range.from > range.to}
                  onClick={() => {
                    if (production) {
                      void productionExport("report");
                      return;
                    }
                    const sessions = data.appointments.filter((a) => {
                      const d = fmt(a.start, {
                        year: "numeric",
                        month: "2-digit",
                        day: "2-digit",
                      })
                        .split("/")
                        .reverse()
                        .join("-");
                      return d >= range.from && d <= range.to;
                    });
                    download(
                      "enso-session-summary.csv",
                      safeCsv([
                        ["date_from", "date_to", "status", "count"],
                        ...[
                          "requested",
                          "confirmed",
                          "completed",
                          "cancelled",
                        ].map((s) => [
                          range.from,
                          range.to,
                          s,
                          sessions.filter((a) => a.status === s).length,
                        ]),
                      ]),
                    );
                    change("Aggregate report exported", "report", (s) => s);
                  }}
                >
                  <ArrowDownToLine size={14} />
                  Export summary
                </button>
              </div>
              {range.from > range.to ? (
                <div className="notice">
                  Start date must be before end date.
                </div>
              ) : (
                (() => {
                  const start = Date.parse(`${range.from}T00:00:00+05:30`),
                    end = Date.parse(`${range.to}T23:59:59.999+05:30`);
                  const appointments = data.appointments.filter(
                    (a) =>
                      Date.parse(a.start) >= start &&
                      Date.parse(a.start) <= end,
                  );
                  const registrations = data.clients.filter(
                    (c) =>
                      Date.parse(c.createdAt) >= start &&
                      Date.parse(c.createdAt) <= end,
                  );
                  const summary = practiceReport(data, range.from, range.to);
                  const returning = summary.returningClients;
                  return (
                    <>
                      <div className="stats">
                        {[
                          ["Total clients", data.clients.length],
                          ["New registrations", registrations.length],
                          ["Sessions in range", appointments.length],
                          ["Returning clients", returning],
                        ].map(([label, v]) => (
                          <div className="stat" key={label}>
                            <label>{label}</label>
                            <strong>{v}</strong>
                            <small>Selected date range where applicable</small>
                          </div>
                        ))}
                      </div>
                      <div className="split">
                        <section className="card">
                          <h2>Session outcomes</h2>
                          {[
                            "requested",
                            "confirmed",
                            "completed",
                            "cancelled",
                          ].map((s) => (
                            <div className="settingsrow" key={s}>
                              <Badge value={s} />
                              <strong>
                                {
                                  appointments.filter((a) => a.status === s)
                                    .length
                                }
                              </strong>
                            </div>
                          ))}
                          <div className="settingsrow">
                            <span>New clients with sessions</span>
                            <b>{summary.newClients}</b>
                          </div>
                          <div className="settingsrow">
                            <span>Returning clients with sessions</span>
                            <b>{returning}</b>
                          </div>
                        </section>
                        <section className="card">
                          <h2>Monthly registrations & sessions</h2>
                          <div className="tablewrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>Month</th>
                                  <th>Registrations</th>
                                  <th>Sessions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {summary.monthly.map((m) => (
                                  <tr key={m.month}>
                                    <td>{m.month}</td>
                                    <td>{m.registrations}</td>
                                    <td>{m.sessions}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <h2 style={{ marginTop: 25 }}>Client status</h2>
                          {["active", "inactive", "archived"].map((s) => (
                            <div className="settingsrow" key={s}>
                              <Badge value={s} />
                              <strong>
                                {
                                  data.clients.filter((c) => c.status === s)
                                    .length
                                }
                              </strong>
                            </div>
                          ))}
                          <p className="subtle" style={{ marginTop: 20 }}>
                            Administrative summaries only. No advanced clinical
                            analytics or payment reporting.
                          </p>
                        </section>
                      </div>
                    </>
                  );
                })()
              )}
            </>
          )}
          {section === "Backups" && (
            <BackupPanel
              production={production}
              state={data}
              attachments={attachments}
            />
          )}
          {section === "Settings" && (
            <>
              {production ? (
                <ProductionAccount notify={notify} />
              ) : (
                <>
                  <div className="notice">
                    Local demo controls are separated from production
                    administration. Live account, MFA, backup and integration
                    actions require an independently configured production
                    environment.
                  </div>
                  <div className="split">
                    <section className="card">
                      <h2>Account & security</h2>
                      {[
                        ["Therapist", "Parul Hande · demo identity"],
                        ["Registration", "No public sign-up"],
                        ["MFA", "Required by production database policies"],
                        ["Inactivity", "15 minutes · demo locks locally"],
                        ["Active session", "This browser · fictional demo"],
                        [
                          "Clinical notes",
                          "Encrypted server payloads in production design",
                        ],
                      ].map(([k, v]) => (
                        <div className="settingsrow" key={k}>
                          <span>{k}</span>
                          <span className="subtle">{v}</span>
                        </div>
                      ))}
                      <button
                        className="btn secondary"
                        style={{ marginTop: 20 }}
                        onClick={() => setLocked(true)}
                      >
                        Lock this demo
                      </button>
                    </section>
                    <section className="card">
                      <h2>Connections & data</h2>
                      {[
                        [
                          "Google Calendar",
                          "Read-only adapter · not connected",
                        ],
                        ["Intake form", "Mapping & review · not connected"],
                        [
                          "Booking form",
                          "Disabled · no separate form confirmed",
                        ],
                        [
                          "Database backups",
                          "Owner must configure and test recovery",
                        ],
                        ["Retention", "Owner-defined policy required"],
                        [
                          "Private attachments",
                          "Production storage policies supplied",
                        ],
                      ].map(([k, v]) => (
                        <div className="settingsrow" key={k}>
                          <span>{k}</span>
                          <span className="subtle">{v}</span>
                        </div>
                      ))}
                      <button
                        className="btn secondary"
                        style={{ marginTop: 20 }}
                        disabled={production}
                        onClick={() => {
                          if (
                            !window.confirm(
                              "Reset all fictional changes in this demo?",
                            )
                          )
                            return;
                          attachments.forEach((a) =>
                            URL.revokeObjectURL(a.url),
                          );
                          setAttachments([]);
                          setData(seed());
                          notify("Fictional demo reset");
                        }}
                      >
                        Reset fictional workspace
                      </button>
                    </section>
                  </div>
                </>
              )}
              <section className="card">
                <div className="cardhead">
                  <div>
                    <h2>Audit trail</h2>
                    <p className="subtle">
                      Demo events contain identifiers and action names, never
                      clinical-note text.
                    </p>
                  </div>
                  <button
                    className="btn secondary"
                    onClick={() => {
                      if (production) {
                        void productionExport("audit");
                        return;
                      }
                      download(
                        "enso-demo-audit.csv",
                        safeCsv([
                          ["timestamp", "action", "entity_id"],
                          ...data.audit.map((a) => [
                            a.at,
                            a.action,
                            a.entityId,
                          ]),
                        ]),
                      );
                      change("Audit exported", "audit", (s) => s);
                    }}
                  >
                    {production
                      ? "Export latest 10,000 audit events"
                      : "Export audit"}
                  </button>
                </div>
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Time (IST)</th>
                        <th>Action</th>
                        <th>Entity ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.audit.map((a) => (
                        <tr key={a.id}>
                          <td>
                            {fmt(a.at, {
                              day: "numeric",
                              month: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </td>
                          <td>{a.action}</td>
                          <td className="mini">{a.entityId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {modal === "client" && (
        <Modal
          title={editClient ? "Edit client" : "Add client"}
          close={() => setModal(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const candidate = {
                id: editClient?.id || uid(),
                code:
                  editClient?.code ||
                  `ENSO-${String(Math.max(0, ...data.clients.map((c) => Number(c.code.split("-")[1]))) + 1).padStart(4, "0")}`,
                createdAt: editClient?.createdAt || new Date().toISOString(),
                ...Object.fromEntries(form),
              };
              const result = clientSchema.safeParse(candidate);
              if (!result.success) {
                notify(
                  result.error.issues
                    .map((i) => `${i.path.join(".")}: ${i.message}`)
                    .join("; "),
                );
                return;
              }
              if (
                matches(
                  data.clients.filter((c) => c.id !== result.data.id),
                  result.data,
                ).length
              ) {
                notify(
                  "Possible duplicate email or mobile. Review the existing client first.",
                );
                return;
              }
              const saved = await change(
                editClient ? "Client updated" : "Client created",
                result.data.id,
                (s) => ({
                  ...s,
                  clients: editClient
                    ? s.clients.map((c) =>
                        c.id === result.data.id ? result.data : c,
                      )
                    : [...s.clients, result.data],
                }),
              );
              if (!saved) return;
              setModal(null);
              notify("Client saved");
            }}
          >
            <div className="fields">
              {[
                ["name", "Full name", "text"],
                ["email", "Email", "email"],
                ["mobile", "Mobile", "tel"],
                ["age", "Age", "number"],
                ["gender", "Gender", "text"],
                ["emergencyContact", "Emergency contact", "text"],
              ].map(([name, label, type]) => (
                <label className="field" key={name}>
                  {label}
                  <input
                    name={name}
                    type={type}
                    required={["name", "email", "mobile", "age"].includes(name)}
                    defaultValue={editClient?.[name as keyof Client] || ""}
                    maxLength={300}
                  />
                </label>
              ))}
              <label className="field">
                Status
                <select
                  aria-label="Status"
                  name="status"
                  defaultValue={editClient?.status || "active"}
                >
                  {["active", "inactive", "archived"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="notice" style={{ marginTop: 20 }}>
              Archiving retains the profile, intake history, appointments and
              note versions.
            </div>
            <button disabled={busy} className="btn" type="submit">
              Save client
            </button>
          </form>
        </Modal>
      )}
      {modal === "appointment" && (
        <Modal
          title={editAppointment ? "Appointment details" : "New appointment"}
          close={() => setModal(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const calendar =
                editAppointment?.source === "calendar" ? editAppointment : null;
              const status = form.get("status");
              const clientId = String(form.get("clientId") ?? "") || null;
              const instant = new Date(
                `${String(form.get("start") ?? "")}:00+05:30`,
              );
              if (!calendar && !Number.isFinite(instant.getTime())) {
                notify("Select a valid start time");
                return;
              }
              const candidate = {
                ...editAppointment,
                id: editAppointment?.id || uid(),
                clientId,
                start: calendar?.start ?? instant.toISOString(),
                end:
                  calendar?.end ??
                  new Date(instant.getTime() + 3600000).toISOString(),
                status,
                manualMatch:
                  calendar && calendar.clientId !== clientId
                    ? !!clientId
                    : editAppointment?.manualMatch,
                localCancellation:
                  calendar && status === "cancelled"
                    ? calendar.status !== "cancelled"
                      ? true
                      : calendar.localCancellation
                    : undefined,
                source: editAppointment?.source || "manual",
                title: editAppointment?.title ?? "Individual therapy",
              };
              const result = appointmentSchema.safeParse(candidate);
              if (!result.success) {
                notify("Check the session details");
                return;
              }
              if (
                !result.data.clientId &&
                (!calendar || status === "completed")
              ) {
                notify("A client must be selected");
                return;
              }
              if (conflict(result.data, data.appointments)) {
                notify(
                  "This time conflicts with another appointment. Choose a different slot.",
                );
                return;
              }
              const saved = await change(
                editAppointment ? "Appointment updated" : "Appointment created",
                result.data.id,
                (s) => ({
                  ...s,
                  appointments: editAppointment
                    ? s.appointments.map((a) =>
                        a.id === result.data.id ? result.data : a,
                      )
                    : [...s.appointments, result.data],
                }),
              );
              if (!saved) return;
              setModal(null);
              notify("Appointment saved");
            }}
          >
            <div className="fields">
              <label className="field">
                Client
                <select
                  aria-label="Client"
                  name="clientId"
                  required={editAppointment?.source !== "calendar"}
                  defaultValue={
                    editAppointment
                      ? (editAppointment.clientId ?? "")
                      : (selected ?? "")
                  }
                >
                  <option value="">Select client…</option>
                  {data.clients
                    .filter(
                      (c) =>
                        c.status !== "archived" ||
                        c.id === editAppointment?.clientId,
                    )
                    .map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.name} · {c.code}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                Start time · Asia/Kolkata
                <input
                  required
                  name="start"
                  type="datetime-local"
                  defaultValue={
                    editAppointment
                      ? new Date(Date.parse(editAppointment.start) + 19800000)
                          .toISOString()
                          .slice(0, 16)
                      : "2026-12-07T17:00"
                  }
                  disabled={editAppointment?.source === "calendar"}
                />
              </label>
              <label className="field">
                Status
                <select
                  aria-label="Status"
                  name="status"
                  defaultValue={editAppointment?.status || "confirmed"}
                >
                  {(editAppointment?.source === "calendar"
                    ? Array.from(
                        new Set([
                          editAppointment.status,
                          ...(editAppointment.status !== "cancelled"
                            ? ["completed", "cancelled"]
                            : editAppointment.localCancellation
                              ? ["confirmed"]
                              : []),
                        ]),
                      )
                    : ["requested", "confirmed", "completed", "cancelled"]
                  ).map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Duration
                <input disabled value="60 minutes" />
              </label>
            </div>
            {editAppointment?.source === "calendar" ? (
              <div className="notice" style={{ marginTop: 20 }}>
                Mark a session Cancelled here if it did not occur. It stays in
                the history and is excluded from completed sessions. Cancel the
                booking in Google Calendar to release its booked time.
                <button
                  disabled={busy}
                  className="btn"
                  type="submit"
                  style={{ marginTop: 15 }}
                >
                  Save appointment
                </button>
              </div>
            ) : (
              <button
                disabled={busy}
                className="btn"
                style={{ marginTop: 24 }}
                type="submit"
              >
                Save appointment
              </button>
            )}
          </form>
        </Modal>
      )}
      {modal === "intake" && editSubmission && (
        <Modal title="Review mapped intake" close={() => setModal(null)}>
          <p>
            The original response is retained. Corrections create a mapping
            history entry.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const values = Object.fromEntries(new FormData(e.currentTarget));
              const selectedSubmission = data.submissions.find(
                (s) => s.id === editSubmission,
              );
              const parsed = (
                selectedSubmission?.source === "client-import"
                  ? clientImportSchema
                  : intakeSchema
              ).safeParse({
                ...values,
                struggles: String(values.struggles)
                  .split(/[;|]/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              });
              if (!parsed.success) {
                notify(
                  parsed.error.issues
                    .map((i) => `${i.path.join(".")}: ${i.message}`)
                    .join("; "),
                );
                return;
              }
              const saved = await change(
                "Intake mapping corrected",
                editSubmission,
                (state) => ({
                  ...state,
                  submissions: state.submissions.map((s) =>
                    s.id === editSubmission
                      ? {
                          ...s,
                          mapped: parsed.data,
                          error: undefined,
                          mappingHistory: [
                            ...(s.mappingHistory || []),
                            {
                              mapped: s.mapped,
                              createdAt: new Date().toISOString(),
                            },
                          ],
                        }
                      : s,
                  ),
                }),
              );
              if (saved) {
                setModal(null);
                notify("Mapping corrected; original response retained");
              }
            }}
          >
            <div className="fields">
              {(data.submissions.find((s) => s.id === editSubmission)
                ?.source === "client-import"
                ? ([
                    "name",
                    "age",
                    "email",
                    "mobile",
                    "gender",
                    "emergencyContact",
                  ] as const)
                : intakeFields
              ).map((field) => {
                const value = data.submissions.find(
                  (s) => s.id === editSubmission,
                )?.mapped[field];
                return (
                  <label className="field" key={field}>
                    {field}
                    {[
                      "goals",
                      "desiredChanges",
                      "successCriteria",
                      "priorAttempts",
                      "medication",
                    ].includes(field) ? (
                      <textarea
                        name={field}
                        defaultValue={String(value || "")}
                      />
                    ) : (
                      <input
                        name={field}
                        defaultValue={
                          Array.isArray(value)
                            ? value.join("; ")
                            : String(value ?? "")
                        }
                        maxLength={10000}
                      />
                    )}
                  </label>
                );
              })}
            </div>
            <button className="btn" style={{ marginTop: 20 }} disabled={busy}>
              Save mapped responses
            </button>
          </form>
        </Modal>
      )}
      {modal === "note" && client && (
        <Modal
          title={editNote ? "Edit clinical note" : "New clinical note"}
          close={() => setModal(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const body = String(form.get("body")).trim();
              const appointmentId =
                noteSessionId ??
                (String(form.get("appointmentId") ?? "") || null);
              if (!body || body.length > 30000) {
                notify("A note must contain 1–30,000 characters");
                return;
              }
              const id = editNote || uid();
              const saved = await change(
                editNote ? "Note version added" : "Note created",
                client.id,
                (s) => ({
                  ...s,
                  notes: editNote
                    ? s.notes.map((n) =>
                        n.id === editNote
                          ? {
                              ...n,
                              versions: [
                                ...n.versions,
                                { body, createdAt: new Date().toISOString() },
                              ],
                            }
                          : n,
                      )
                    : [
                        ...s.notes,
                        {
                          id,
                          clientId: client.id,
                          appointmentId,
                          versions: [
                            { body, createdAt: new Date().toISOString() },
                          ],
                        },
                      ],
                }),
              );
              if (!saved) return;
              setNoteVersion((v) => {
                const next = { ...v };
                delete next[id];
                return next;
              });
              setModal(null);
              notify("New note version saved; earlier versions retained");
            }}
          >
            {noteSessionId || editNote ? (
              <p className="subtle">
                {(() => {
                  const id =
                    noteSessionId ||
                    data.notes.find((note) => note.id === editNote)
                      ?.appointmentId;
                  const appointment = clientAppointments.find(
                    (entry) => entry.id === id,
                  );
                  return appointment
                    ? `Session · ${sessionDate(appointment.start)}`
                    : "Client-level note";
                })()}
              </p>
            ) : (
              <label className="field">
                Save note under
                <select name="appointmentId" aria-label="Save note under">
                  <option value="">Client only</option>
                  {clientAppointments.map((appointment) => (
                    <option value={appointment.id} key={appointment.id}>
                      {sessionDate(appointment.start)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field" style={{ marginTop: 20 }}>
              Clinical note
              <textarea
                name="body"
                required
                maxLength={30000}
                style={{ minHeight: 250 }}
                defaultValue={
                  data.notes.find((n) => n.id === editNote)?.versions.at(-1)
                    ?.body ||
                  "Observation:\n\nIntervention:\n\nProgress:\n\nFollow-up plan:\n"
                }
              />
            </label>
            <p className="subtle">
              {production
                ? "Each edit preserves the previous version."
                : "Fictional content only. Each edit preserves the previous version."}
            </p>
            <button disabled={busy} className="btn" type="submit">
              Save note version
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

type AdminData = {
  settings: {
    retentionDays: number | null;
    intakeMapping: Record<string, string>;
    backupRestoreVerifiedAt: string | null;
    profileName: string;
  };
  sessions: {
    session_id: string;
    created_at: string;
    last_seen_at: string;
    revoked_at: string | null;
  }[];
  integrations: {
    source: string;
    last_success_at: string | null;
    last_error_code: string | null;
  }[];
  configured: {
    calendar: boolean;
    intake: boolean;
    google: boolean;
    automaticSync: boolean;
  };
  audit: { id: string; at: string; action: string; entity_id: string }[];
};
function ProductionAccount({ notify }: { notify: (message: string) => void }) {
  const [password, setPassword] = useState("");
  const [admin, setAdmin] = useState<AdminData | null>(null);
  const [page, setPage] = useState(0);
  const [mappingText, setMappingText] = useState("");
  const [working, setWorking] = useState(false);
  async function load(index = page) {
    const res = await fetch(`/api/admin?page=${index}`);
    if (!res.ok) {
      notify("Could not load account controls");
      return;
    }
    const data = await res.json();
    setAdmin(data);
    setMappingText(JSON.stringify(data.settings.intakeMapping, null, 2));
  }
  useEffect(() => {
    void load();
  }, [page]);
  async function authAction(action: string) {
    setWorking(true);
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, password }),
    });
    if (!res.ok) {
      notify("Account action failed. Check your session and try again.");
      setWorking(false);
      return;
    }
    location.replace("/login");
  }
  async function saveSettings() {
    if (!admin) return;
    setWorking(true);
    try {
      const mapping = JSON.parse(mappingText);
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settings",
          settings: { ...admin.settings, intakeMapping: mapping },
        }),
      });
      if (!res.ok) throw Error();
      notify("Practice settings saved");
      await load();
    } catch {
      notify("Settings not saved. Check the mapping and values.");
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <section className="card">
        <h2>Account controls</h2>
        <p>
          Changing the password or revoking sessions signs you out. MFA is
          required for all workspace access; factor recovery is performed by the
          account owner in Supabase.
        </p>
        <label className="field">
          New password (minimum 14 characters)
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={14}
            maxLength={128}
          />
        </label>
        <div className="toolbar" style={{ marginTop: 16 }}>
          <button
            className="btn"
            disabled={working || password.length < 14}
            onClick={() => authAction("password")}
          >
            Change password & sign out
          </button>
          <button
            className="btn secondary"
            disabled={working}
            onClick={() => {
              if (window.confirm("Sign out all sessions?"))
                void authAction("revoke");
            }}
          >
            Revoke all sessions
          </button>
        </div>
      </section>
      {admin && (
        <>
          <section className="card">
            <h2>Active & recent sessions</h2>
            {admin.sessions.map((session) => (
              <div className="settingsrow" key={session.session_id}>
                <div>
                  Session {session.session_id.slice(0, 8)}
                  <p className="subtle">
                    Last activity{" "}
                    {fmt(session.last_seen_at, {
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
                <Badge
                  value={
                    session.revoked_at
                      ? "revoked"
                      : Date.parse(session.last_seen_at) < Date.now() - 900000
                        ? "expired"
                        : "active"
                  }
                />
                <button
                  className="btn secondary"
                  disabled={!!session.revoked_at}
                  onClick={async () => {
                    const res = await fetch("/api/admin", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "revokeSession",
                        sessionId: session.session_id,
                      }),
                    });
                    if (res.ok) await load();
                    else notify("Could not revoke session");
                  }}
                >
                  Revoke
                </button>
              </div>
            ))}
          </section>
          <section className="card">
            <h2>Practice, retention & integration settings</h2>
            <div className="fields" style={{ marginTop: 20 }}>
              <label className="field">
                Therapist display name
                <input
                  value={admin.settings.profileName}
                  onChange={(e) =>
                    setAdmin({
                      ...admin,
                      settings: {
                        ...admin.settings,
                        profileName: e.target.value,
                      },
                    })
                  }
                />
              </label>
              <label className="field">
                Retention period in days (owner policy)
                <input
                  type="number"
                  min="1"
                  max="36500"
                  value={admin.settings.retentionDays ?? ""}
                  onChange={(e) =>
                    setAdmin({
                      ...admin,
                      settings: {
                        ...admin.settings,
                        retentionDays: e.target.value
                          ? Number(e.target.value)
                          : null,
                      },
                    })
                  }
                />
              </label>
            </div>
            <details style={{ marginTop: 20 }}>
              <summary>Advanced intake column mapping</summary>
              <label className="field" style={{ marginTop: 12 }}>
                Form question IDs and portal fields (JSON)
                <textarea
                  value={mappingText}
                  onChange={(e) => setMappingText(e.target.value)}
                />
              </label>
              <p className="subtle">
                The portal detects recognised questions from the connected form.
                Add a mapping here if a question title is unclear.
              </p>
            </details>
            <div className="toolbar">
              <button className="btn" disabled={working} onClick={saveSettings}>
                Save practice settings
              </button>
            </div>
            {Object.entries(admin.configured).map(([key, value]) => (
              <div className="settingsrow" key={key}>
                <span>{key}</span>
                <Badge
                  value={value ? "configured (not verified)" : "not configured"}
                />
              </div>
            ))}
            {admin.integrations.map((i) => (
              <div className="settingsrow" key={i.source}>
                <span>{i.source}</span>
                <span className="subtle">
                  Last success:{" "}
                  {i.last_success_at
                    ? fmt(i.last_success_at, {
                        day: "numeric",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      })
                    : "never"}{" "}
                  · {i.last_error_code || "No recorded error"}
                </span>
              </div>
            ))}
          </section>
          <section className="card">
            <h2>Backup & recovery</h2>
            <p>
              Database backups and private files are managed separately in the
              owner’s Supabase project. This page records the owner’s recovery
              drill; it does not create or verify a provider backup.
            </p>
            <div className="settingsrow">
              <span>Owner-reported recovery drill</span>
              <span>
                {admin.settings.backupRestoreVerifiedAt
                  ? fmt(admin.settings.backupRestoreVerifiedAt)
                  : "Not recorded"}
              </span>
            </div>
            <button
              className="btn secondary"
              style={{ marginTop: 16 }}
              onClick={() => {
                if (
                  window.confirm(
                    "Have you restored both the database and private files into an isolated environment and verified fictional records?",
                  )
                )
                  setAdmin({
                    ...admin,
                    settings: {
                      ...admin.settings,
                      backupRestoreVerifiedAt: new Date().toISOString(),
                    },
                  });
              }}
            >
              Record completed recovery drill
            </button>
            <p className="subtle" style={{ marginTop: 12 }}>
              Use Save practice settings above to retain this confirmation.
              Follow docs/PRODUCTION.md for the recovery procedure.
            </p>
          </section>
          <section className="card">
            <div className="cardhead">
              <h2>Audit history · page {page + 1}</h2>
              <div className="row">
                <button
                  className="btn secondary"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </button>
                <button
                  className="btn secondary"
                  disabled={admin.audit.length < 100}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
            {admin.audit.map((a) => (
              <div className="activity" key={a.id}>
                {a.action} · {a.entity_id}
                <small>
                  {fmt(a.at, {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </small>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}
