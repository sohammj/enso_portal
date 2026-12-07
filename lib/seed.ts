import { PortalState, Intake } from "./domain";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const sampleIntake: Intake = {
  name: "Mira Sen",
  age: 29,
  gender: "Woman",
  email: "mira@example.test",
  mobile: "+91 90000 00001",
  emergencyContact: "Fictional contact · 90000 00099",
  referralSource: "Through friend",
  goals: "Build a calmer weekly routine.",
  medication: "None reported in this fictional example",
  stress: 3,
  desiredChanges: "More space for rest and creative practice.",
  struggles: ["Creative blocks/Difficulties", "Career"],
  successCriteria: "A consistent weekly routine.",
  priorAttempts: "Tried journaling.",
  commitment: 8,
  healingAgreement: "Yes I am aware",
  advanceAgreement: "I Agree",
  cancellationAgreement: "Yes I Agree",
};
export function seed(): PortalState {
  const names = [
    "Mira Sen",
    "Aarav Rao",
    "Leela Shah",
    "Kabir Das",
    "Tara Mehta",
    "Nila Roy",
  ];
  const clients = names.map((name, i) => ({
    id: id(i + 1),
    code: `ENSO-${String(i + 1).padStart(4, "0")}`,
    name,
    email: `${name.split(" ")[0].toLowerCase()}@example.test`,
    mobile: `+91 90000 0000${i + 1}`,
    status: (i === 4 ? "inactive" : "active") as "active" | "inactive",
    createdAt: `2026-${i < 3 ? "12" : "11"}-0${i + 1}T06:00:00Z`,
    age: 24 + i,
    gender: "Not specified",
    emergencyContact: "Fictional emergency contact",
  }));
  return {
    clients,
    appointments: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({
      id: id(100 + n),
      clientId: clients[n % 6].id,
      start: `2026-12-${String(n === 6 ? 4 : 7 + Math.floor(n / 3)).padStart(2, "0")}T${String(4 + (n % 3) * 2).padStart(2, "0")}:30:00Z`,
      end: `2026-12-${String(n === 6 ? 4 : 7 + Math.floor(n / 3)).padStart(2, "0")}T${String(5 + (n % 3) * 2).padStart(2, "0")}:30:00Z`,
      status: n === 2 ? "requested" : n === 6 ? "completed" : "confirmed",
      source: n === 1 ? "calendar" : "manual",
      externalId: n === 1 ? "fictional-calendar/event-1" : undefined,
      title: "Individual therapy",
    })),
    notes: [
      {
        id: id(201),
        clientId: id(1),
        appointmentId: null,
        versions: [
          {
            body: "Fictional training note.\nObservation: reflected on weekly routines.\nPlan: explore a short creative exercise.\nProgress: identified one achievable next step.",
            createdAt: "2026-12-06T10:00:00Z",
          },
        ],
      },
    ],
    submissions: [
      {
        id: id(301),
        externalId: "fictional-intake-1",
        source: "intake",
        raw: { ...sampleIntake },
        mapped: sampleIntake,
        clientId: null,
        status: "review",
        receivedAt: "2026-12-07T05:00:00Z",
      },
    ],
    audit: [
      {
        id: id(401),
        at: "2026-12-07T05:00:00Z",
        action: "Demo workspace opened",
        entityId: "demo",
      },
    ],
  };
}
