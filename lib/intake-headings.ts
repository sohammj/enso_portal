import { intakeFields, Intake } from "./domain";
export const normalizeIntakeHeading = (heading: string) =>
  heading
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const aliases: Record<keyof Intake, string[]> = {
  name: ["name", "full name", "your name", "client name"],
  age: ["age", "your age", "age in years"],
  gender: ["gender", "your gender"],
  email: ["email", "email id", "email address", "e mail address", "your email"],
  mobile: [
    "mobile",
    "mobile number",
    "contact number",
    "phone number",
    "phone",
    "telephone",
  ],
  emergencyContact: [
    "emergency contact details name and number",
    "emergency contact details",
    "emergency contact",
  ],
  referralSource: [
    "how did you find about me",
    "how did you find out about me",
    "how did you hear about us",
    "referral source",
  ],
  goals: [
    "what do you hope to accomplish through counselling do you have any goal in your mind",
    "what do you hope to accomplish through counselling",
    "counselling goals",
    "goals",
  ],
  medication: [
    "are you currently on any medication please specify",
    "are you taking any medication",
    "medication",
    "psychiatric medication",
  ],
  stress: [
    "what is your current level of stress overall",
    "current level of stress",
    "stress level",
  ],
  desiredChanges: [
    "what are important changes you would like to make in your life",
    "desired changes",
  ],
  struggles: [
    "what areas of your life you are currently struggling with",
    "what areas of your life are you currently struggling with",
    "struggle categories",
  ],
  successCriteria: [
    "how will you know that you have made these changes",
    "success criteria",
  ],
  priorAttempts: [
    "have you done anything so far to solve the problem or reach the goal or outcome what has worked or what has not worked",
    "have you done anything so far to solve the problem or reach the goal or outcome",
    "prior attempts",
  ],
  commitment: [
    "on a scale of 1 to 10 how committed do you feel to these changes",
    "on the scale of 1 to 10 how committed are you to get the results and changes you desire",
    "commitment",
    "commitment level",
  ],
  healingAgreement: [
    "healing agreement",
    "therapy agreement",
    "i am aware that healing is ongoing process and requires long time and commitment",
  ],
  advanceAgreement: [
    "advance agreement",
    "advance payment agreement",
    "for online sessions all the payments will be done in advance only once payment is done then slots will be booked and confirmed therapist will not be responsible if payment is not done on time and slot is given to other person",
  ],
  cancellationAgreement: [
    "cancellation agreement",
    "cancellation policy",
    "counsellor reserves a right to charge 50 of the session fee in case of last minute cancelation",
  ],
};
export const columnAliases = Object.fromEntries(
  intakeFields.flatMap((field) =>
    [field, ...aliases[field]].map((heading) => [
      normalizeIntakeHeading(heading),
      field,
    ]),
  ),
) as Record<string, keyof Intake>;

export function detectIntakeField(title: string): keyof Intake | undefined {
  const heading = normalizeIntakeHeading(title);
  if (Object.hasOwn(columnAliases, heading)) return columnAliases[heading];
  if (
    /\b(?:medication|medications|medicines)\b/.test(heading) &&
    /\b(?:taking|currently|prescribed|psychiatric)\b/.test(heading)
  )
    return "medication";
  if (heading.startsWith("what do you hope to accomplish through counsel"))
    return "goals";
  if (heading.startsWith("have you done anything so far to solve"))
    return "priorAttempts";
  if (
    /\bcommitted\b.*\b(?:change|changes|therapy|process)\b/.test(heading) ||
    /\b(?:1 to 10|1 10)\b.*\bcommit\w*/.test(heading)
  )
    return "commitment";
  if (
    /\b(?:cancel\w*|reschedul\w*)\b/.test(heading) &&
    /\b(?:agree|aware|understand|acknowledge)\b/.test(heading)
  )
    return "cancellationAgreement";
  if (
    /\b(?:advance|ahead|before the session)\b/.test(heading) &&
    /\b(?:pay\w*|booking|fee|fees)\b/.test(heading) &&
    /\b(?:agree|aware|understand|acknowledge)\b/.test(heading)
  )
    return "advanceAgreement";
  if (
    /\bhealing\b/.test(heading) &&
    /\b(?:agree|aware|understand|acknowledge)\b/.test(heading)
  )
    return "healingAgreement";
  return undefined;
}

export function detectImportMapping(
  rows: Record<string, unknown>[],
): Record<string, string> {
  const headers = Object.keys(rows[0] ?? {});
  const recognized = headers.map((heading) => ({
    heading,
    field: detectIntakeField(heading),
  }));
  return Object.fromEntries(
    recognized.map(({ heading, field }) => [
      heading,
      field &&
      recognized.filter((candidate) => candidate.field === field).length === 1
        ? field
        : "",
    ]),
  );
}
