import { expect, test, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";

async function downloadedZip(page: Page, button: string) {
  const downloadEvent: Promise<Download> = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  const download = await downloadEvent;
  return unzipSync(await readFile((await download.path())!));
}

test("client and practice ZIPs contain original session files and versioned notes", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByAltText("Enso Counselling & Art Therapy Centre"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Appointments", exact: true }).click();
  await page
    .getByRole("button", { name: /Notes and files for Mira Sen on/ })
    .first()
    .click();
  const session = page.getByRole("region", { name: "Session records" });
  const original = Buffer.from(
    "%PDF-1.4\n% Fictional archive fixture\n%%EOF\n",
  );
  await session.getByLabel("Select documents to upload").setInputFiles({
    name: "session-copy.pdf",
    mimeType: "application/pdf",
    buffer: original,
  });
  await expect(
    session.getByText("session-copy.pdf", { exact: true }),
  ).toBeVisible();
  await session.getByRole("button", { name: "Add session note" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Clinical note")
    .fill("Fictional archive note version one.");
  await dialog.getByRole("button", { name: "Save note version" }).click();
  await session.getByRole("button", { name: "Edit note" }).click();
  await dialog
    .getByLabel("Clinical note")
    .fill("Fictional archive note version two.");
  await dialog.getByRole("button", { name: "Save note version" }).click();

  const client = await downloadedZip(page, "Download client records");
  const manifest = JSON.parse(strFromU8(client["manifest.json"]));
  expect(manifest.demo).toBe(true);
  expect(manifest.clients).toHaveLength(1);
  expect(manifest.attachments).toHaveLength(1);
  const path: string = manifest.attachments[0].path;
  expect(path).toMatch(
    /^clients\/ENSO-0001\/sessions\/.+\/documents\/.+session-copy.pdf$/,
  );
  expect(Buffer.from(client[path])).toEqual(original);
  const versions = Object.keys(client).filter(
    (entry) => entry.includes("/sessions/") && entry.endsWith(".txt"),
  );
  expect(
    versions.map((entry) => strFromU8(client[entry])).join("\n"),
  ).toContain("Fictional archive note version one.");
  expect(
    versions.map((entry) => strFromU8(client[entry])).join("\n"),
  ).toContain("Fictional archive note version two.");

  await page.getByRole("button", { name: "Backups", exact: true }).click();
  const practice = await downloadedZip(page, "Download all records");
  expect(
    JSON.parse(strFromU8(practice["manifest.json"])).clients.length,
  ).toBeGreaterThan(1);
  expect(Buffer.from(practice[path])).toEqual(original);
  expect(
    await page.getByText("Month-end backups", { exact: true }).count(),
  ).toBe(1);
});
