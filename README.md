# PrintPress GH

Web app for a Ghana print press: offset and digital quoting, invoices, payments,
and lobbies for CS, Production, Designer, Accounts, Customers and Admin.
React + Vite + Tailwind, with Supabase for the database, sign-in and storage.

## Run it locally

1. Install Node.js 22.
2. `npm install`
3. Copy `.env.example` to `.env.local` and fill in the Supabase URL and anon key.
4. `npm run dev`, then open http://localhost:5173

Database changes live in `supabase/` as numbered SQL files. Run any new ones
in order in the Supabase SQL editor. Edge-function secrets (Google Drive) are
described in `supabase/functions/.env.example`.

## Excel backups

The whole database can be saved as one Excel workbook: an **About** sheet
(date and row count per table), then a sheet for every table. Values too long
for an Excel cell (large quote snapshots) go whole into a **Long values** sheet.
Uploaded files (artwork, finals) are not part of the backup.

### From the app

Admin → Archive → **Download Excel backup**. It contains what the signed-in
admin can read.

### Automatically, on an office computer

This reads every table with the Supabase secret key, so the file is complete,
and keeps working copies on that computer if Supabase is ever unreachable.

1. On that computer: install Node.js 22, copy this project, run `npm install`.
2. Copy `.env.backup.example` to `.env.backup` and fill in `SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API).
   Keep this file on this computer only. The secret key bypasses every access
   rule: never commit it, put it in `.env.local`, or add it to Netlify.
3. Test it: `npm run backup:excel`. A file such as
   `backups/printpress-backup-2026-12-05_0900.xlsx` appears. The newest 30 are
   kept (change with `BACKUP_KEEP`; `BACKUP_DIR` changes the folder).
4. Schedule it daily:
   - **Windows**: Task Scheduler → Create Basic Task → Daily → Start a program:
     `cmd.exe`, arguments `/c cd /d "C:\path\to\project" && npm run backup:excel`.
   - **macOS / Linux**: `crontab -e`, then add
     `0 18 * * * cd "/path/to/project" && npm run backup:excel >> backups/backup.log 2>&1`
     (with nvm, use the full path to `npm`, from `which npm`).

The script exits with an error and writes no file if it can't read any table
(no internet, wrong key), so a failed run never replaces good backups.

## Offline mode

An admin can keep working when the internet is down: quoting, invoices and
quotations, recording payments, jobs and expenditures.

**Turn it on (needs internet, once):** sign in as an admin on the office computer,
then Admin → Archive → **Offline mode (this device)**, enter your password and
click *Turn on offline mode on this device*. The browser downloads a copy of the
database (IndexedDB).

**Signing in with no internet:** Admin, CS and Production staff can sign in
offline on a computer where offline mode is on, once they have signed in there
online at least once since it was turned on. They use their usual login page and
password; the password is checked on the computer against a salted PBKDF2 hash
(the password itself is never stored). Customers, designers and accounts can't
sign in offline. Admin → Archive → Offline mode lists who can, with **Remove**.

Offline changes are sent with the access of whoever made them: when CS or
Production sign in online again, their own changes are sent; an admin's online
sign-in sends everyone's. Staff sign-ins refresh only the rows they can see;
the admin's refresh makes the copy complete again (deleted rows removed).
When the internet comes back the badge shows **Sign in again to sync**.

**Opening the app with no internet:**
- `npm run dev`: the app is served by your own computer, so it opens offline as
  long as the dev server is running. Use `http://localhost:5173` (offline
  sign-in needs localhost or https; a network IP address over http won't work).
- Built app (Netlify): a service worker stores the app the first time it's
  opened online with offline mode on.

**How it works**

- Online, everything goes to Supabase as usual. The copy is refreshed every
  5 minutes and a few seconds after each change.
- If a request fails for lack of internet, the app switches to the copy
  (header badge: **Offline**). Changes are saved on the device and queued.
- Every 20 seconds it checks for internet; when it's back, queued changes are
  sent in order and the copy is refreshed (badge: **Syncing…**, then **Online**).
- A change the server refuses (e.g. a permission rule) is kept and shown under
  Offline mode with **Retry** / **Discard**, and doesn't hold up the others.
- New rows get their id on the device, so a change sent twice is never doubled.
  If the same record was edited online and offline, the last one sent wins.

**Limits:** offline mode is per browser. On a shared computer the copy holds all
business data whoever is signed in, so turn it on only where staff are trusted. File uploads,
Google Drive, emails, creating users and Clear database need internet. The
copy holds all business data: use it only on a trusted computer, and *Turn off*
deletes it. Admin → Archive → Download Excel backup also works offline and
saves the copy.

Code: `src/lib/offline/` (engine = query interpreter, store = IndexedDB,
sync = detection/queue/refresh) and the wrapper in `src/lib/supabase.js`.
