import { expect, test } from "@playwright/test";

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n% Fictional session upload fixture\n%%EOF\n"),
});

test("notes and files are saved directly to a session and grouped in the client profile", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Appointments", exact: true }).click();
  await page
    .getByRole("button", { name: /Notes and files for Mira Sen on/ })
    .first()
    .click();

  const session = page.getByRole("region", { name: "Session records" });
  await session.getByRole("button", { name: "Add session note" }).click();
  const note = page.getByRole("dialog");
  await note
    .getByLabel("Clinical note")
    .fill("Fictional note linked to this session.");
  await note.getByRole("button", { name: "Save note version" }).click();
  await expect(
    session.getByText("Fictional note linked to this session."),
  ).toBeVisible();

  await session
    .getByLabel("Select documents to upload")
    .setInputFiles(pdf("session-worksheet.pdf"));
  await expect(
    session.getByText("session-worksheet.pdf", { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Documents", exact: true }).click();
  const docsSession = page
    .locator(".session-document-group")
    .filter({ hasText: "session-worksheet.pdf" });
  await expect(docsSession).toBeVisible();
  await page
    .getByLabel("Select documents to upload")
    .setInputFiles(pdf("client-consent.pdf"));
  await expect(
    page.getByText("client-consent.pdf", { exact: true }),
  ).toBeVisible();
  await expect(
    docsSession.getByText("client-consent.pdf", { exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Notes by session" }),
  ).toBeVisible();
  await expect(
    page.getByText("Fictional note linked to this session."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open session", exact: true }).click();
  await expect(
    session.getByText("session-worksheet.pdf", { exact: true }),
  ).toBeVisible();
  await expect(
    session.getByText("client-consent.pdf", { exact: true }),
  ).toHaveCount(0);
});

test("a Google booking can be marked cancelled in its session records and restored", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Appointments", exact: true }).click();
  const calendarRow = page
    .locator(".session")
    .filter({ hasText: "12:00 pm" })
    .filter({ hasText: "Aarav Rao" })
    .first();
  await expect(
    calendarRow.getByText("confirmed", { exact: true }),
  ).toBeVisible();
  await calendarRow
    .getByRole("button", { name: /Notes and files for Aarav Rao/ })
    .click();
  const session = page.getByRole("region", { name: "Session records" });
  await session.getByRole("button", { name: "Edit appointment" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByLabel("Start time · Asia/Kolkata")).toBeDisabled();
  await editor.getByLabel("Status", { exact: true }).selectOption("cancelled");
  await editor.getByRole("button", { name: "Save appointment" }).click();
  await expect(session.getByText("cancelled", { exact: true })).toBeVisible();
  await session.getByRole("button", { name: "Edit appointment" }).click();
  await editor.getByLabel("Status", { exact: true }).selectOption("confirmed");
  await editor.getByRole("button", { name: "Save appointment" }).click();
  await expect(session.getByText("confirmed", { exact: true })).toBeVisible();
});
