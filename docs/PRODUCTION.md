# Production setup, release gates and recovery

No real client records, account passwords or refresh tokens are needed for development. The owner performs production setup in her own accounts. Do not paste secrets into a chat, repository, screenshot or issue.

## Independent accounts and deployment

1. Create a new **private** GitHub repository and a separate Vercel project. Do not connect this project to the public Enso website or use its environment variables. Restrict repository access and require MFA for account owners. Commit only source, lockfile, migrations and fictional fixtures. No `.env.local`, database dump, private attachment or test database is included.
2. Create an independent Supabase project in an owner-approved region. Apply all migrations in numerical order to an empty staging project first. Disable public signup, anonymous auth and unused login providers in hosted Auth settings. `supabase/config.toml` is a local configuration reference; it does not change hosted settings by itself. Set strong password requirements, authentication rate limits, the exact HTTPS site URL and restricted redirect URLs. Enable TOTP enrollment/verification. Do not disable RLS.
3. Provision exactly one therapist through the Supabase administrator interface (never public signup), then insert its UUID into `public.therapist`. Its singleton constraint rejects a second therapist. Set the same UUID in `THERAPIST_USER_ID`. The therapist chooses her own password and enrolls TOTP on first login. Store recovery instructions outside the app with the owner.
4. Configure the Vercel environment from `.env.example`. Use `APP_MODE=production`; production cannot render the local demo. Required fields: Supabase project URL and publishable key, therapist UUID, exact HTTPS `APP_ORIGIN`, a separately generated 32-byte base64 `CLINICAL_ENCRYPTION_KEY`, at least 32 random characters in `SESSION_SIGNING_SECRET`, and Upstash Redis REST URL/token. Never use a service key as the publishable key. Use separate keys and databases for staging and production.
5. Use Node 24 LTS, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`. Set Vercel project access and log retention appropriately. Do not enable session replay, analytics capturing inputs, request-body logging, or client-side error payload capture. Production CSP uses per-request script nonces, denies framing and external connections from the browser, and allows inline styles for layout. Test the generated headers on the deployed HTTPS origin.
6. Supabase Auth tokens are server-managed; session activity is also enforced in the database. Use short provider JWT lifetimes and test refresh and global revocation. The app’s 15-minute inactivity and 12-hour absolute limits cannot be revived by changing browser local storage. Verify token/session behavior on the actual hosted Auth service.

## Google, historical imports and backup storage

Follow the [owner setup guide](OWNER-SETUP.md) for the account and data map, [Google setup](GOOGLE.md) for read-only authorisation and import configuration, and [backup setup](BACKUPS.md) for independent Storage, encryption keys and offline recovery.

Verify Google and Storage on an owner-controlled staging project with fictional records. Choose provider database backup coverage separately. Test each month-end archive with files from both client and session folders. Download from the backup account with the portal closed and verify that decryption, note history and original files work. Restore the service itself into an isolated project using a provider database copy, Storage object backup and the clinical key. The portal recovery record captures who performed a check and when.

## Required release evidence

- Full test suite, including PostgreSQL tests, typecheck, build and browser tests.
- Fresh migration and permission tests against a **full local Supabase stack or staging project**, not only the included PostgreSQL interface harness.
- Real Supabase password/TOTP enrollment/challenge, recovery, refresh, session expiry, global/individual revocation and disabled signup tests.
- Anonymous, wrong UUID, AAL1, missing/expired/revoked session and direct REST/storage denial. Verify both positive and negative operations on every clinical table.
- Upload and private-download tests against Storage, invalid signatures/types, maximum size, malformed images/PDFs and file lifecycle. Downloads are forced attachments, never inline executable documents. No antivirus/content-disarm service is included; assess that requirement before enabling document uploads.
- Google fictional integration suite in the owner’s staging accounts and automatic-job authorization checks.
- A restore drill for both database and files, key recovery and an interrupted retention-purge test.
- Expected-volume load tests, response/request size checks, bounded import tests and multi-tab conflicts. Requests fail visibly rather than silently losing records. If the practice history exceeds the workspace response budget, add paginated loading before release.
- HTTPS headers, no indexing, generic error/log inspection, rate-limit outage/flood tests and credential rotation.
- Owner walkthrough, documented retention and backups, private repository/deployment ownership and restricted/removed developer access.

Do not enable real data until these gates pass. Local tests alone are not evidence of regulatory compliance or end-to-end cloud security. No GitHub repository, Vercel deployment or Supabase production project has been created by the local build.
