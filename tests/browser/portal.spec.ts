import { test, expect } from "@playwright/test";
import { sampleIntake } from "../../lib/seed";
import { safeCsv } from "../../lib/domain";
test("dashboard, client creation, duplicate protection and archive", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Good morning, Parul." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clients", exact: true }).click();
  await page.getByRole("button", { name: "Add client", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Fictional Test Client");
  await dialog.getByLabel("Email", { exact: true }).fill("test@example.test");
  await dialog.getByLabel("Mobile", { exact: true }).fill("9000000123");
  await dialog.getByLabel("Age", { exact: true }).fill("33");
  await dialog.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByRole("status")).toHaveText("Client saved");
  await page
    .getByRole("button", { name: "Fictional Test Client", exact: false })
    .first()
    .click();
  await page.getByRole("button", { name: "Edit profile" }).click();
  await dialog.getByLabel("Email", { exact: true }).fill("mira@example.test");
  await dialog.getByRole("button", { name: "Save client" }).click();
  await expect(page.getByRole("status")).toContainText("duplicate");
  await dialog.getByLabel("Email", { exact: true }).fill("test@example.test");
  await dialog.getByLabel("Status", { exact: true }).selectOption("archived");
  await dialog.getByRole("button", { name: "Save client" }).click();
  await expect(
    page.getByText("archived", { exact: true }).first(),
  ).toBeVisible();
});
test("appointment conflict detection and cancellation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New appointment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Client", { exact: true })
    .selectOption({ label: "Mira Sen · ENSO-0001" });
  await dialog.getByLabel("Start time · Asia/Kolkata").fill("2026-12-07T10:00");
  await dialog.getByRole("button", { name: "Save appointment" }).click();
  await expect(page.getByRole("status")).toContainText("conflicts");
  await dialog.getByLabel("Start time · Asia/Kolkata").fill("2026-12-07T17:00");
  await dialog.getByRole("button", { name: "Save appointment" }).click();
  await expect(page.getByRole("status")).toHaveText("Appointment saved");
  await page.getByRole("button", { name: "Appointments", exact: true }).click();
  const session = page.locator(".session").filter({ hasText: "5:00 pm" });
  await expect(session).toBeVisible();
  await session.getByRole("button", { name: "confirmed", exact: true }).click();
  await dialog.getByLabel("Status", { exact: true }).selectOption("cancelled");
  await dialog.getByRole("button", { name: "Save appointment" }).click();
  await expect(session.getByText("cancelled", { exact: true })).toBeVisible();
});
test("note edit preserves previous versions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Clients", exact: true }).click();
  await page.getByRole("button", { name: "MS Mira Sen" }).click();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await page.getByRole("button", { name: "Edit note" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Clinical note")
    .fill("Fictional second version.");
  await page.getByRole("button", { name: "Save note version" }).click();
  await expect(
    page.getByText("Fictional second version.", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Note version").selectOption("0");
  await expect(
    page.getByText("Fictional training note.", { exact: false }).first(),
  ).toBeVisible();
});
test("direct Google Forms CSV auto-maps, creates a clear client and replays safely", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  const record = {
    ...sampleIntake,
    name: "Fictional Imported Client",
    email: "imported@example.test",
    mobile: "9000000456",
    struggles: sampleIntake.struggles.join(";"),
  };
  const headings = Object.keys(record).map(
    (key) =>
      ({
        name: "Your name",
        email: "Email address",
        mobile: "Mobile number",
        stress: "What is your current level of stress (overall)?",
      })[key] ?? key,
  );
  const csv = safeCsv([
    ["Timestamp", ...headings],
    ["2026/11/30 10:15:00 AM GMT+05:30", ...Object.values(record)],
  ]);
  await page.locator("input[type=file]").setInputFiles({
    name: "fictional.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByText("1 ready to import · 0 blocked")).toBeVisible();
  await page.getByRole("button", { name: "Import ready rows" }).click();
  await expect(
    page.getByRole("heading", { name: "Fictional Imported Client" }),
  ).toBeVisible();
  const card = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Fictional Imported Client" }),
  });
  await expect(card.getByText("matched", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clients", exact: true }).click();
  await expect(
    page
      .getByRole("button", { name: "Fictional Imported Client", exact: false })
      .first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  await page.locator("input[type=file]").setInputFiles({
    name: "fictional.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Import ready rows" }).click();
  await expect(
    page.getByRole("heading", { name: "Fictional Imported Client" }),
  ).toHaveCount(1);
});
test("fixture sync updates without duplicating appointments and mobile does not overflow", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Intake & sync/ }).click();
  await page.getByRole("button", { name: "Run fictional read sync" }).click();
  await page.getByRole("button", { name: "Run fictional read sync" }).click();
  await page.getByRole("button", { name: "Appointments", exact: true }).click();
  await expect(page.locator(".session")).toHaveCount(8);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
});
test("unconfigured production API denies records and attachments", async ({
  request,
}) => {
  for (const endpoint of [
    "/api/records",
    "/api/sync",
    "/api/backup",
    "/api/attachments?clientId=00000000-0000-4000-8000-000000000001",
  ]) {
    const response = await request.get(endpoint);
    expect(response.status()).toBe(403);
    const body = await response.text();
    expect(body).not.toContain("mira@example.test");
  }
  const response = await request.post("/api/records", {
    headers: { Origin: "https://evil.example" },
    data: {},
  });
  expect(response.status()).toBe(403);
});

test("basic client-directory import does not invent intake answers", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  await page.getByLabel("Import type").selectOption("clients");
  await page.locator("input[type=file]").setInputFiles({
    name: "fictional-directory.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "name,age,email,mobile\nFictional Directory Client,32,directory@example.test,9000000654",
    ),
  });
  await expect(page.getByText("1 ready to import · 0 blocked")).toBeVisible();
  await page.getByRole("button", { name: "Import ready rows" }).click();
  const card = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Fictional Directory Client" }),
  });
  await expect(card.getByText("matched", { exact: true })).toBeVisible();
  await card.getByText("Mapped intake fields", { exact: true }).click();
  await expect(card.getByText("healingAgreement", { exact: true })).toHaveCount(
    0,
  );
});

test("enrollment displays the Supabase SVG data URI correctly", async ({
  page,
}) => {
  const qr =
    "data:image/svg+xml;utf-8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="black"/></svg>',
    );
  await page.route("**/api/auth", (route) =>
    route.fulfill({
      json: {
        step: "enroll",
        factorId: "00000000-0000-4000-8000-000000000099",
        qr,
      },
    }),
  );
  await page.goto("/login");
  await page
    .getByLabel("Email", { exact: true })
    .fill("fictional@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("fictional-only-password");
  await page.getByRole("button", { name: "Continue securely" }).click();
  const image = page.getByAltText("Authenticator enrollment QR code");
  await expect(image).toHaveAttribute("src", qr);
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(100);
});

test("an incomplete historical intake can be linked to a verified client", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "fictional-google-history.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Timestamp,Name,Age,Email address,Mobile number\n2026/11/30 09:15:00 GMT+05:30,Fictional Historical Mira,29,mira@example.test,9000000001",
    ),
  });
  await page
    .getByRole("button", { name: "Import ready rows", exact: true })
    .click();
  const response = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Fictional Historical Mira",
        exact: true,
      }),
    });
  await expect(response.getByText("review", { exact: true })).toBeVisible();
  await response
    .getByLabel("Match submission to client")
    .selectOption({ label: "ENSO-0001 · Mira Sen" });
  await response.getByRole("button", { name: "Link or create client" }).click();
  await expect(response.getByText("matched", { exact: true })).toBeVisible();
  await response.getByText("Mapped intake fields", { exact: true }).click();
  await expect(
    response.getByText("healingAgreement", { exact: true }),
  ).toHaveCount(0);
});
