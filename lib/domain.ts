import { z } from "zod";
export const intakeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  age: z.coerce.number().int().min(1).max(120),
  gender: z.string().max(100).default(""),
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((v) => v.toLowerCase()),
  mobile: z
    .string()
    .trim()
    .regex(/^\+?[\d ()-]{8,20}$/)
    .refine((mobile) => {
      const digits = mobile.replace(/\D/g, "");
      return digits.length >= 8 && digits.length <= 15;
    }, "Enter 8 to 15 digits"),
  emergencyContact: z.string().max(300).default(""),
  referralSource: z.string().min(1).max(200),
  goals: z.string().min(1).max(10000),
  medication: z.string().max(2000).default(""),
  stress: z.coerce.number().int().min(1).max(5),
  desiredChanges: z.string().min(1).max(10000),
  struggles: z.array(z.string().max(200)).min(1).max(20),
  successCriteria: z.string().min(1).max(10000),
  priorAttempts: z.string().min(1).max(10000),
  commitment: z.coerce.number().int().min(1).max(10),
  healingAgreement: z.string().min(1).max(500),
  advanceAgreement: z.string().min(1).max(500),
  cancellationAgreement: z.string().min(1).max(500),
});
export type Intake = z.infer<typeof intakeSchema>;
export const clientImportSchema = intakeSchema.pick({
  name: true,
  age: true,
  email: true,
  mobile: true,
  gender: true,
  emergencyContact: true,
});
export const clientSchema = z.object({
  id: z.uuid(),
  code: z.string().regex(/^ENSO-\d{4,}$/),
  name: z.string().trim().min(2).max(120),
  email: z
    .string()
    .trim()
    .pipe(z.email())
    .transform((v) => v.toLowerCase()),
  mobile: z
    .string()
    .trim()
    .regex(/^\+?[\d ()-]{8,20}$/)
    .refine((mobile) => {
      const digits = mobile.replace(/\D/g, "");
      return digits.length >= 8 && digits.length <= 15;
    }, "Enter 8 to 15 digits"),
  status: z.enum(["active", "inactive", "archived"]),
  createdAt: z.iso.datetime(),
  age: z.coerce.number().int().min(1).max(120),
  gender: z.string().max(100),
  emergencyContact: z.string().max(300),
});
export type Client = z.infer<typeof clientSchema>;
export const appointmentSchema = z
  .object({
    id: z.uuid(),
    clientId: z.uuid().nullable(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    status: z.enum(["requested", "confirmed", "completed", "cancelled"]),
    source: z.enum(["manual", "calendar", "booking-form"]),
    externalId: z.string().max(300).optional(),
    identityFingerprint: z.string().max(100).optional(),
    manualMatch: z.boolean().optional(),
    localCancellation: z.literal(true).optional(),
    identityReview: z.literal(true).optional(),
    attendeeEmailHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    title: z.string().max(200),
  })
  .superRefine((a, ctx) => {
    if (Date.parse(a.end) - Date.parse(a.start) !== 3600000)
      ctx.addIssue({
        code: "custom",
        message: "Appointments must last 60 minutes",
        path: ["end"],
      });
  });
export type Appointment = z.infer<typeof appointmentSchema>;
export type Note = {
  id: string;
  clientId: string;
  appointmentId: string | null;
  versions: { body: string; createdAt: string }[];
};
export type Submission = {
  id: string;
  externalId: string;
  source: "intake" | "client-import";
  raw: Record<string, unknown>;
  mapped: Partial<Intake>;
  clientId: string | null;
  status: "review" | "matched" | "rejected";
  receivedAt: string;
  responseTime?: string;
  partialIntakeReviewed?: true;
  mapping?: Record<string, string>;
  mappingHistory?: { mapped: Partial<Intake>; createdAt: string }[];
  error?: string;
};
export type Audit = {
  id: string;
  at: string;
  action: string;
  entityId: string;
};
export type PortalState = {
  clients: Client[];
  appointments: Appointment[];
  notes: Note[];
  submissions: Submission[];
  audit: Audit[];
};
export const normalizePhone = (v: string) =>
  v.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
export function matches(
  clients: Client[],
  identity: { email?: string; mobile?: string },
) {
  const email = identity.email?.trim().toLowerCase(),
    phone = normalizePhone(identity.mobile || "");
  return clients.filter(
    (c) =>
      (!!email && c.email.toLowerCase() === email) ||
      (!!phone && normalizePhone(c.mobile) === phone),
  );
}
export function conflict(candidate: Appointment, existing: Appointment[]) {
  return (
    candidate.status !== "cancelled" &&
    existing.some(
      (a) =>
        a.id !== candidate.id &&
        a.status !== "cancelled" &&
        Date.parse(candidate.start) < Date.parse(a.end) &&
        Date.parse(candidate.end) > Date.parse(a.start),
    )
  );
}
export function upsertCalendar(
  current: Appointment[],
  incoming: Appointment[],
) {
  const result = [...current];
  for (const event of incoming) {
    if (event.source !== "calendar" || !event.externalId)
      throw new Error("Stable calendar identity required");
    const i = result.findIndex(
      (a) => a.source === "calendar" && a.externalId === event.externalId,
    );
    if (i < 0) result.push(event);
    else
      result[i] = {
        ...event,
        id: result[i].id,
        clientId: result[i].clientId ?? event.clientId,
      };
  }
  return result;
}
export function safeCsv(rows: unknown[][]) {
  return rows
    .map((row) =>
      row
        .map((v) => {
          let s = String(v ?? "");
          if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
          return '"' + s.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}
export const intakeFields = Object.keys(intakeSchema.shape) as (keyof Intake)[];
