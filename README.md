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
