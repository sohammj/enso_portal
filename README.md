# Enso Mind Matters · Therapist portal

Standalone Next.js / TypeScript / Tailwind application. It does not share the public Enso website, database, deployment, or authentication. The portal covers the agreed therapist workflows, including the expanded session records, direct Google import and portable backups. No payments, invoices, reminders, messaging, multiple therapist accounts, client portal, form builder, or advanced clinical analytics.

## Run the fictional demo

Use Node 24 LTS (Node >=22.12 is required) and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open http://127.0.0.1:3000. `APP_MODE=demo` runs locally. A Vercel deployment with no `APP_MODE` and no live credentials displays the fictional demo. You can also set `APP_MODE=hosted-demo` there to select it explicitly. Production APIs stay locked in either demo mode. Records and uploaded demo files stay in browser memory and reset on reload. Do not enter real information.

Hosted demos do not register scheduled jobs. `vercel.json` leaves the schedule list empty. When preparing a separate production deployment, set `APP_MODE=production`, configure the service credentials, and arrange the Google and backup schedules described in the production guides.

## What is implemented

- Dashboard counts, upcoming sessions, intake queue, activity and monthly summaries.
- Client directory, search, status filters, add/edit/archive, unique IDs and identity collision checks.
- Client profiles with intake history, original submissions, appointments, notes, documents and timeline.
- 60-minute appointments in Asia/Kolkata; day/week/month/list views; requests, confirmation, cancellation, rescheduling and conflict checks.
- Google Calendar **read-only** reconciliation: pagination, incremental cursors, expired-cursor recovery, cancellations and stable Calendar/event identity. Appointment schedules remain in Google. No Google event creation endpoint exists.
- Intake Forms read adapter and scheduled pull, original response retention, question-ID mapping, mapping corrections/history, validation, automatic creation or linking for clear matches, and a review queue for exceptions.
- CSV and XLSX preview/import with column mapping, duplicate detection, errors, templates, and replay identity. Both complete intake imports and simpler client-directory imports are supported. No clinical agreements are invented to fill incomplete historical records.
- Notes and files saved directly from sessions or against a client. Client profiles group both scopes. Notes retain every version.
- Optional private PDF/PNG/JPEG files, bounded uploads, private storage policies and authenticated downloads.
- Administrative reports, date filtering, formula-safe CSV export and audit history.
- Complete portable client and practice ZIPs and scheduled month activity plus encrypted full backups in a separately owned Storage project.
- Therapist-only password login, TOTP enrollment/challenge, server authorization, session revocation, 15-minute inactivity and 12-hour absolute session limits, persistent rate limits, encryption, RLS, immutable audit records, retention deletion and no indexing.
- Production settings for account/session controls, intake mappings, connection/sync state, retention and owner-recorded backup recovery drills.

The booking-form adapter is intentionally disabled: the supplied booking system is Google Calendar appointment schedules. Intake agreement answers are stored as answers; there is no payment functionality.

## Verification

```sh
npm run typecheck
npm test
npm run build
APP_MODE=demo npm run dev -- --port 3107
npm run test:browser
```

Database tests must run separately with an **isolated local test PostgreSQL admin URL**, never a production URL:

```sh
TEST_DATABASE_URL=postgresql://localhost:55439/postgres npm test
```

The database suite creates and drops its own `enso_test_*` database. It uses a small auth/storage interface harness, not a full Supabase installation. If the variable is absent, those tests are explicitly skipped. See [verification scope](docs/VERIFICATION.md).

## Production handover

Start with the [owner setup guide](docs/OWNER-SETUP.md). Follow [production setup and release gates](docs/PRODUCTION.md), [architecture](docs/ARCHITECTURE.md), and [therapist guide](docs/THERAPIST-GUIDE.md). Never copy demo records into production. Production fails closed when required configuration is missing. No real Google connection, cloud deployment, restore drill or production permission test is claimed by the local demo.
