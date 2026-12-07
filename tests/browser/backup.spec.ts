import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { encryptArchive } from "../../lib/backup-service";

test("decrypt an independent backup locally without the portal", async ({
  page,
}) => {
  const archive = zipSync({
    "fictional.txt": strToU8("Fictional practice record"),
  });
  const key = randomBytes(32);
  const encrypted = encryptArchive(archive, key);
  const tool = resolve(process.cwd(), "public/enso-backup-unlock.html");

  await page.goto(pathToFileURL(tool).href);
  await page.getByLabel("Backup file").setInputFiles({
    name: "fictional-backup.enso",
    mimeType: "application/octet-stream",
    buffer: encrypted,
  });
  await page.getByLabel("Backup key").fill(randomBytes(32).toString("base64"));
  await page.getByRole("button", { name: "Unlock and download ZIP" }).click();
  await expect(page.getByRole("status")).toContainText("Unable to unlock");
  await page.getByLabel("Backup key").fill(key.toString("base64"));
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Unlock and download ZIP" }).click();
  const download = await saved;
  expect(download.suggestedFilename()).toBe("fictional-backup.zip");
  expect(new Uint8Array(await readFile(await download.path()))).toEqual(
    archive,
  );
  await expect(page.getByRole("status")).toContainText("ZIP ready");
});
