# Therapist walkthrough

The local demo contains fictional records and resets on reload. Use it to practise the workflow.

## Clients and sessions

Open **Clients** and select a client to see contact details, original intakes, sessions, notes, documents and the timeline. **Notes** and **Documents** combine client-level records with groups for each session. Use the scope selector in Documents when uploading from the client profile.

From **Appointments** or a client’s session list, open **Notes & files** beside the session. Select **Add session note** or choose one or more files. Selecting PDF, PNG or JPEG files up to 3 MB each starts the upload immediately. The list updates once each file is saved. Editing a note creates a new version and keeps the earlier versions available.

Google bookings come in as **Confirmed** in India time. Make changes to the booked time in Google Calendar. Within the portal, set **Completed** after a session or **Cancelled** if it did not happen. A cancelled session leaves the upcoming list and stays in the historical record. Use a manual appointment for sessions arranged outside Google and check the selected slot.

## New and historical intake responses

Once Google is connected, scheduled sync reads new responses. Clear new identities can create client profiles, and responses with matching email and mobile can link to an existing client. **Intake review** is for missing answers, conflicting contacts or potential matches. Review the original and link the right person. An incomplete historical form can be attached to a verified existing client with the missing answers left blank.

For older responses, download the CSV from Google Forms under **Responses → More → Download responses (.csv)**. Upload it through **Import records**. You can also use a Google Sheets XLSX export. The portal detects recognised columns and shows the preview immediately. Edit detected columns or pick the date order for ambiguous dates if needed. Select **Import ready rows**. Previously imported rows are recognised on retry. Choose **Client directory** for a basic contact spreadsheet.

## Take your records with you

Open a client and select **Download client records**, or open **Backups → Download all records**. Each archive has a ZIP manifest and folders for clients and sessions with original files, appointments, intakes and every note version. For a multipart export, download all parts and extract them in the same folder.

After the owner connects independent backup storage, **Backups** lists a month’s activity archive and a complete snapshot for each completed run. You can access the encrypted `.enso` files through the backup project directly. Keep the offline unlock tool and its key under the practice’s control. See the [backup recovery walkthrough](BACKUPS.md).

## Account and records management

Use **Settings** to change your password, review sessions, check Google status and record the recovery drill. Save exported material to an owner-controlled encrypted device or storage account. Set inactive or archive for records you no longer need in active work. Permanent deletion follows the configured retention period and is separate from cancellation.

A stale save is rejected when another session changes the workspace first. Keep the draft privately, reload and compare the current record before saving. Lock the portal when leaving your device.
