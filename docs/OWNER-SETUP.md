# Connect the Enso therapist portal

For a first setup, use a blank intake form or a private copy with fictional responses and a test appointment calendar. The data and backup projects can both be created under the practice's Supabase organisation. Keeping backup files in a separate project gives the owner a second place to retrieve them if the portal or primary project is down.

| Account | What it holds |
| --- | --- |
| Practice Google account | The existing intake form, appointment schedule and appointment calendar. The portal reads responses and bookings after the account owner grants access. |
| Primary Supabase project | Therapist sign-in, clients, appointments, intake responses and encrypted clinical note content. Original uploaded files live in the private `clinical` bucket. |
| Separate backup Supabase project | Month-end archives encrypted with a separate owner-held key. Retrieve files from **Backups** in the portal or directly from the backup project’s Storage dashboard. |
| Private GitHub repository and Vercel project | Source code and deployment. Vercel runs Google sync and month-end archive jobs. Provider keys belong in server environment settings. |
| Upstash Redis database | Login and request rate limits. It stores keyed counters and expiration times. |

## First items to confirm

1. Identify the Google account that owns the intake form and appointment calendar. Find the form’s **editor** URL and the Calendar ID under its settings. The booking page link identifies the public appointment schedule but does not authorise reading bookings. Share the names or a blank form schema if you want help with setup. Keep credentials and submissions in the owner’s accounts.
2. Choose the Supabase organisation and region. Create an empty primary project and an independent project for backups. A practice-owned GitHub repository and Vercel team should own the source and deployment.
3. Apply the SQL migrations in numerical order to staging. Then configure the therapist user, MFA, allowlist, keys and rate limiter using [production setup](PRODUCTION.md). The primary project URL and keys connect the app to its database and Storage. The backup project has separate credentials and receives encrypted archive files.
4. Connect read-only Google access using [Google setup](GOOGLE.md). Verify one fictional booking arrives confirmed, a change appears once, and a new intake creates a profile or matches the right one. Run the old-response upload using a fictional export before moving the practice history.
5. Follow [backup setup](BACKUPS.md) to verify one month archive and full snapshot. Download directly from the backup project's Storage, decrypt with the owner-held key, and open a note and original attachment outside the portal. Supabase’s database backups do not include Storage object contents. Keep the clinical encryption key for provider restores and the separate backup key for opening portable archives. [Supabase database backup coverage](https://supabase.com/docs/guides/platform/backups)

The Vercel configuration schedules sync every 15 minutes. Choose a plan that supports that frequency before deployment. [Vercel Cron Jobs limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)

## Day-to-day import and portability

For an older Google Forms response export, open the form's **Responses** tab, select **More**, then choose **Download responses (.csv)**. Upload that CSV in the portal. A Google Sheets XLSX export also works. Preview the identified fields and check any dated or incomplete rows before importing. With Google connected, ongoing responses are pulled automatically. [Google Forms response exports](https://support.google.com/docs/answer/139706/7009814)

To keep a standalone copy, select **Download client records** in a client profile or **Download all records** in Backups. Use an owner-controlled encrypted location for downloaded clinical files. The monthly schedule creates encrypted archives in the separate backup account, avoiding clinical attachments in inboxes. Keep access to the account and the backup key with the practice owner so she can open the records even if the portal is unavailable.
