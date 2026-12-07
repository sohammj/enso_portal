import type { PortalState } from "./domain";
import {
  planBackup,
  selectClientRecords,
  type BackupAttachment,
} from "./backup-format";

function startDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadDemoBackup(
  state: PortalState,
  attachments: (BackupAttachment & { url: string })[],
  clientId?: string,
) {
  const { records, attachments: selected } = clientId
    ? selectClientRecords(state, attachments, clientId)
    : { records: state, attachments };
  const { zipPart, partCount } = planBackup(
    records,
    selected.map(({ url: _url, ...metadata }) => metadata),
    { demo: true },
  );
  for (let part = 0; part < partCount; part += 1) {
    const zip = await zipPart(part, async (id) => {
      const attachment = attachments.find((file) => file.id === id);
      if (!attachment?.url.startsWith("blob:"))
        throw Error("Demo attachment unavailable");
      const response = await fetch(attachment.url);
      if (!response.ok) throw Error("Demo attachment unavailable");
      return new Uint8Array(await response.arrayBuffer());
    });
    startDownload(
      new Blob([new Uint8Array(zip)], { type: "application/zip" }),
      `enso-fictional-${clientId ? "client" : "practice"}${partCount > 1 ? `-part-${part + 1}` : ""}.zip`,
    );
  }
}

export async function downloadPortalBackup(
  scope: "all" | "client",
  clientId?: string,
): Promise<{ url: string; name: string }[]> {
  const response = await fetch("/api/backup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope, clientId }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Error(body?.error || "The archive could not be prepared.");
  }
  if (response.headers.get("content-type")?.includes("application/zip")) {
    startDownload(
      await response.blob(),
      scope === "client" ? "enso-client.zip" : "enso-practice.zip",
    );
    return [];
  }
  const body = await response.json();
  return body.downloads;
}
