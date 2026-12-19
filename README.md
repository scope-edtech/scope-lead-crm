# Scope CRM

A small CRM for the Nashik Internship Meta leads. New leads arrive in the Google Sheet; the team works them here: calls, WhatsApps, meetings, notes, status, stage and follow-ups.

- **BDEs** see only the leads assigned to them.
- **Admins** see everything, assign leads, manage the team and watch all activity.
- Every save is a **commit in a private GitHub repo**, so there is a complete history of who changed what and when.

## How it works

```
Meta lead ads ─► Google Sheet (Sheet 2) ─ read every ~30 s ─┐
                                                            ▼
                         Netlify: app (public/) + API (netlify/functions/api.mjs)
                                                            │ each save = 1 commit
                                                            ▼
                         PRIVATE GitHub repo (DATA_REPO)
                           users.json          team, roles, scrambled passwords
                           config.json         session key (created automatically)
                           leads/<id>.json     owner, status, stage, next follow-up, full history
```

The sheet is only for intake. After the one-time import, update leads in the CRM, not in the sheet.

## Pages

| Page | Who | What |
| --- | --- | --- |
| Today | everyone | Overdue and due-today follow-ups, new leads to call, this week's follow-ups |
| Leads | everyone | All your leads with status, stage, owner and follow-up filters; admins can tick leads and assign them |
| Pipeline | everyone | Open leads in columns by stage |
| Unassigned | admin | Leads with no owner; assign them, or share them out equally between BDEs |
| Team | admin | Per-BDE stats, add people, invite and reset links, roles, deactivate, one-time import from the sheet |
| Activity | admin | Every call, message, meeting, note and assignment, newest first |

Click any lead to call or WhatsApp it, log what happened, change status and stage, set the next follow-up, and see its full history.

## Hosting: GitHub Pages site + Vercel server + Supabase database

- **Site:** GitHub Pages serves `docs/` from the `github-pages` branch (built by `browser/build.mjs`). When `browser/api-url.txt` holds the Vercel address, every `/api/*` call goes there and nobody needs the connect screen.
- **Server:** Vercel runs `api/index.js` (the same API as `netlify/functions/api.mjs`). Production branch: `github-pages`.
- **Data:** Supabase table `crm_files` (one row per user list, settings and lead) and `crm_history` (one row per save). Run [`supabase/setup.sql`](supabase/setup.sql) once in the Supabase SQL editor.
- **Vercel environment variables:** `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (the service_role secret, never put it in the site), `SETUP_CODE`, and optionally `GITHUB_TOKEN`: on first use an empty Supabase copies everything from the GitHub data repo once.

## Lead sources

The CRM reads new leads from several Google Sheet tabs at once (`SHEET_SOURCES`, a JSON list of `{ "id": "<sheet id>", "tab": "<tab name>", "label": "<shown in the CRM>" }`). The GitHub Pages build has these built in, and they can be changed per device under **Connection settings → Lead sheets**:

| Sheet | Tab | Shown as |
| --- | --- | --- |
| Job Guarantee Leads | Sheet2 | Meta: Nashik internship (Nov) |
| Job Guarantee Leads | NASHIK INTERNSHIP FORM V2 (v3) | Meta: Nashik internship (Dec) |
| Scope Landing Page Leads | Sheet1 | Website landing page |

Meta lead-form tabs and the website form are recognised from their header row. Website rows with no real mobile number (test rows) are skipped. Every sheet must be shared as "Anyone with the link can view". The Leads page has a **Source** filter. Write-back to the sheet (below) only applies to the tab with "Handled by" / "Status" columns (Sheet2).

## Two-way sync with the Google Sheet

- **Sheet → CRM (automatic):** about every minute the CRM re-reads Sheet 2. If "Handled by", "Status", "Sub status" or a "Call Remark" changed in the sheet, the lead is updated in the CRM and its history shows "Updated in the Google Sheet". A "Handled by" name must match an active BDE's first name; otherwise the owner is left as is and a note says why.
- **CRM → Sheet:** every save (call, WhatsApp, meeting, note, status, stage, assignment) also updates that lead's row: "Handled by", "Status", "Sub status", and the note goes into the next empty "Call Remark" column (or is added to the last one), e.g. `No answer - called twice - 12 Dec (Janhavi)`. If the sheet can't be reached, the update is queued and retried automatically.
- The CRM remembers what it last wrote to each row, so its own writes are never read back as edits.
- Team → **Google Sheet sync** shows the status, anything queued, and has a **Sync now** button.

### Set up writing to the sheet (once, about 5 minutes)

1. Open the lead sheet → **Extensions → Apps Script**. Replace everything in `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs) and click **Save**.
2. **Project Settings** (gear icon) → **Script properties** → **Add script property**: name `CRM_SECRET`, value: a long random password you make up. Save.
3. **Deploy → New deployment** → type **Web app** → Execute as **Me**, Who has access **Anyone** → **Deploy**. Allow the permissions Google asks for (it needs to edit this sheet). Copy the **Web app URL**.
4. In Netlify → scope-lead-crm → **Environment variables**, add `SHEET_WRITE_URL` = the Web app URL and `SHEET_WRITE_SECRET` = the same value as `CRM_SECRET`. Then **Deploys → Trigger deploy**.
5. In the CRM, Team → Google Sheet sync should show "CRM → Sheet: connected".

If you later edit the script, use **Deploy → Manage deployments → Edit → New version** so the URL stays the same.

## Use it as a phone app

The CRM installs like an app (no Play Store or App Store needed) and has its own phone layout: bottom tab bar, lead cards, full-screen lead panel with big Call and WhatsApp buttons.

- **Android (Chrome):** open the CRM link → tap **Install** on the banner, or ⋮ menu → **Install app**.
- **iPhone (Safari):** open the CRM link → **Share** → **Add to Home Screen** → **Add**.
- **Computer (Chrome/Edge):** the install icon in the address bar, or account menu → **Install app**.

Lead data is never stored on the phone: only the app's own files are cached, so it opens fast. When you change `crm.css`/`crm.js`, bump their `?v=` number in `index.html` **and** in `public/sw.js` (and its `VERSION`) so phones pick up the update.

## Setup on Netlify

1. Create a **private** GitHub repo for the data, e.g. `scope-crm-data` (tick "Add a README").
2. Create a **fine-grained personal access token** (GitHub → Settings → Developer settings → Fine-grained tokens):
   repository access **only `scope-crm-data`**, permission **Contents: Read and write**.
3. In Netlify: **Add new project → Import from GitHub → this repo**, then add these environment variables:
   `GITHUB_TOKEN`, `DATA_REPO` (`owner/scope-crm-data`), `SHEET_ID`, `SHEET_GID`, `SETUP_CODE`.
4. Deploy, open the site and create the first admin account with the setup code.
5. In **Team**: add BDEs and admins and send each person their invite link (they choose their own password). Then press **Import from sheet**.

## Accounts and security

- Passwords are stored as scrypt hashes; nobody, admins included, can read them. Forgotten password: an admin sends a **reset password link** from Team.
- Invite and reset links work once and expire after 7 days.
- Sessions last 7 days. Deactivating someone, changing their role or their password signs them out everywhere at once.
- Saving a lead that someone else changed a moment earlier is refused ("someone else just updated this lead"), so no update is silently lost.

## Run locally

```
# .env (git-ignored)
DATA_DIR=.data
SHEET_ID=...
SHEET_GID=...
SETUP_CODE=any-local-code

node scripts/dev-server.mjs    # http://localhost:8890
```

With `DATA_DIR` set, data is kept in a local folder instead of GitHub.

## Host on GitHub Pages only (no Netlify)

`docs/` is a build of this app whose API runs **inside the browser**, so GitHub Pages is the only host needed. Data still lives in the private data repo.

- Rebuild after changing anything in `public/` or `netlify/`: `cd browser && npm install && npm run build`, then commit `docs/`.
- Pages: Settings → Pages → Deploy from a branch → this branch, folder `/docs`.
- First visit on each device shows **Connect to your data**: data repo, a fine-grained token (Contents read/write on that repo only), sheet id and gid, and a setup code. Settings stay in that browser; **Connection settings** on the sign-in page changes them.
- Limits compared with Netlify: the token is held by every device, so sign-in and per-BDE visibility are enforced by the app, not by a server. Share the token only with the team and keep the data repo private. Writing back to the sheet needs the Apps Script URL and secret entered in Connection settings.
