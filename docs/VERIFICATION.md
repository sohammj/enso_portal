# Verification record · 7 December 2026

## Completed locally

- TypeScript strict typecheck: passed.
- Optimized Next.js production build with Webpack: passed. The local Turbopack worker could not bind its worker port in this execution environment; the project uses the supported Webpack compiler for reproducible local builds.
- 52 automated unit, security, API-fixture, import, reporting and real-PostgreSQL tests: passed, including all 16 database tests (none skipped in the full run).
- 8 Chromium browser workflows: passed. These cover creation/edit/archive, duplicate protection, appointment conflicts and cancellation, immutable note history, intake CSV preview/review, replay-safe import, basic-directory import without invented agreements, repeated Calendar fixture sync, mobile overflow unauthorized API denial and mocked authenticator QR rendering.
- A real XLSX fixture was parsed. Formula-bearing XLSX, expanded-size overflow, wrong format, oversized CSV, invalid intake ranges and duplicate file identities were rejected.
- PostgreSQL 14 migration execution and RLS/permission checks: passed against an isolated throwaway database with a minimal Supabase auth/storage interface harness. Cases include anonymous, wrong identity, AAL1, active/expired/revoked sessions, immutable notes/audits, private storage, retention expiry/purge, service-job projection restrictions, actual concurrent writers and atomic appointment-slot swaps.
- Production dependency audit: zero known vulnerabilities reported at the time of the final check. Dependency versions and the lockfile are pinned; future advisories still require maintenance.
- Desktop screenshot inspected and a 390-pixel-wide viewport checked for page overflow. The demo uses fictional `.test` contacts and no real Google request, record or credential.

## Not verified and not claimed

No private GitHub remote, Vercel deployment or real Supabase project was created. Password/TOTP flows have not been exercised against hosted Supabase Auth. The database harness is not the complete Supabase stack. Actual Storage upload/download policies, Google OAuth permissions, real Forms/Calendar responses, cron delivery, deployment headers, provider backups, key recovery and restoration must be tested in the owner’s staging environment using fictional entries. Full browser-based production login, session refresh/revocation and real provider outages also remain staging release gates.

No penetration-test certification, legal/regulatory compliance, antivirus scanning, clinical outcome validation or production capacity certification is claimed. The included production checklist identifies these operational and deployment limits explicitly. A full expected-volume test is required before real records are imported.

## Reproducing checks

Run `npm ci`, `npm run typecheck`, `npm run build` and `npm test` using the committed lockfile. To run database tests, provide `TEST_DATABASE_URL` pointing only to an isolated local PostgreSQL admin connection. The test suite creates/drops a temporary database and never requires real records. To run browser tests, start `APP_MODE=demo npm run dev -- --port 3107`, then `npm run test:browser`. Browser failures retain traces locally; only fictional test data should appear in them. No test database, dependency directory, environment secret, trace or production build cache is included in the source archive.

The optimized production server was also checked locally: demo rendering was blocked, records returned 403 without configuration, cron returned 401 without its bearer secret, the workspace redirected to login, signup returned 404, and nonce CSP/no-index headers were present. These are local HTTP checks, not hosted-provider verification.

## Session records, Google import and backup update

The updated local suite passed 70 tests, including 19 PostgreSQL cases, plus 13 Chromium workflows. The PostgreSQL run applied all four migrations and ran the backup permission and month publication assertions. It checks that scheduled intake can create and link a profile atomically, Google bookings can remain confirmed when their times overlap, manual collisions are blocked, and a session file cannot belong to a different client.

Browser checks used fictional data. They covered direct Google CSV automatic mapping, safe replay, historical intake linking with missing answers left blank, local cancellation and restoration, immediate client/session uploads, and original document and note version recovery from both client and practice ZIP exports. The offline unlock tool rejects a wrong key and recovers the original ZIP with the correct key without the portal. Hosted Google authorisation, deployed schedule delivery, and independent Supabase storage remain staging checks for the owner’s selected accounts.
