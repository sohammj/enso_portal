import {
  Client,
  Intake,
  PortalState,
  Submission,
  clientImportSchema,
  intakeFields,
  intakeSchema,
  matches,
  normalizePhone,
} from "./domain";

// Invalid answers remain available in raw; mapped only contains values safe to edit and save.
export function validatedPartialIntake(
  answers: Record<string, unknown>,
): Partial<Intake> {
  return Object.fromEntries(
    intakeFields.flatMap((field) => {
      if (!(field in answers)) return [];
      const parsed = intakeSchema.shape[field].safeParse(answers[field]);
      return parsed.success ? [[field, parsed.data]] : [];
    }),
  );
}

function normalizedIdentity(
  client: Client,
  identity: { email: string; mobile: string },
) {
  return (
    client.email.trim().toLowerCase() === identity.email.trim().toLowerCase() &&
    normalizePhone(client.mobile) === normalizePhone(identity.mobile)
  );
}

function equivalentResponse(a: Submission, b: Submission) {
  if (
    a.source !== "intake" ||
    b.source !== "intake" ||
    a.externalId.startsWith("import:") === b.externalId.startsWith("import:")
  )
    return false;
  const live = a.externalId.startsWith("import:") ? b : a;
  const file = live === a ? b : a;
  // Revised Forms responses have their own immutable provider identity. Preserve them even if
  // the exported CSV rounded the timestamp and the person resubmitted identical answers.
  if (
    typeof live.raw.createTime !== "string" ||
    (typeof live.raw.lastSubmittedTime === "string" &&
      live.raw.lastSubmittedTime !== live.raw.createTime)
  )
    return false;
  const fileTime = file.responseTime;
  const liveTime = live.responseTime ?? live.receivedAt;
  if (
    !fileTime ||
    Math.floor(Date.parse(fileTime) / 1000) !==
      Math.floor(Date.parse(liveTime) / 1000)
  )
    return false;
  const one = intakeSchema.safeParse(a.mapped);
  const two = intakeSchema.safeParse(b.mapped);
  if (!one.success || !two.success) return false;
  return intakeFields.every((field) => {
    if (field === "struggles")
      return (
        JSON.stringify([...one.data.struggles].sort()) ===
        JSON.stringify([...two.data.struggles].sort())
      );
    if (field === "mobile")
      return (
        normalizePhone(one.data.mobile) === normalizePhone(two.data.mobile)
      );
    return one.data[field] === two.data[field];
  });
}

export function mergeIntakeSubmissions(
  state: PortalState,
  incoming: Submission[],
  makeId: () => string,
  now = new Date().toISOString(),
): PortalState {
  const clients = [...state.clients];
  const submissions = [...state.submissions];
  const externalIds = new Set(submissions.map((s) => s.externalId));
  const byIntakeSecond = new Map<number, Submission[]>();
  const responseSecond = (s: Submission) =>
    Math.floor(Date.parse(s.responseTime ?? s.receivedAt) / 1000);
  const index = (s: Submission) => {
    if (s.source !== "intake") return;
    const second = responseSecond(s);
    const list = byIntakeSecond.get(second) ?? [];
    list.push(s);
    byIntakeSecond.set(second, list);
  };
  submissions.forEach(index);
  let nextCode =
    Math.max(0, ...clients.map((c) => Number(c.code.slice(5)))) + 1;
  for (const original of incoming) {
    if (
      externalIds.has(original.externalId) ||
      byIntakeSecond
        .get(responseSecond(original))
        ?.some((s) => equivalentResponse(s, original))
    )
      continue;
    const submission: Submission = {
      ...original,
      clientId: null,
      status: "review",
    };
    const parsed = (
      submission.source === "client-import" ? clientImportSchema : intakeSchema
    ).safeParse(submission.mapped);
    if (!parsed.success) {
      submission.error = "INTAKE_VALIDATION_REQUIRED";
    } else {
      const answer = parsed.data;
      const candidates = matches(clients, answer);
      const exact = candidates[0];
      if (
        candidates.length === 1 &&
        exact.status !== "archived" &&
        normalizedIdentity(exact, answer)
      ) {
        submission.clientId = exact.id;
        submission.status = "matched";
        delete submission.error;
      } else if (
        candidates.length === 0 &&
        normalizePhone(answer.mobile).length >= 8
      ) {
        const client: Client = {
          id: makeId(),
          code: `ENSO-${String(nextCode++).padStart(4, "0")}`,
          name: answer.name,
          age: answer.age,
          email: answer.email,
          mobile: answer.mobile,
          gender: answer.gender,
          emergencyContact: answer.emergencyContact,
          status: "active",
          createdAt: now,
        };
        clients.push(client);
        submission.clientId = client.id;
        submission.status = "matched";
        delete submission.error;
      } else {
        submission.error =
          candidates.length === 1 && exact?.status === "archived"
            ? "ARCHIVED_CLIENT_MATCH"
            : "CLIENT_IDENTITY_REVIEW";
      }
    }
    submissions.push(submission);
    externalIds.add(submission.externalId);
    index(submission);
  }
  return { ...state, clients, submissions };
}
