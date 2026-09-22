# Xtract Upload — phone bill/card reader (Google Apps Script)

**Resuming work here? Read `HANDOFF.md` first — it is the pick-up file.**
Self-contained: assume no memory file and no prior chat.

Three things that matter before you touch anything:

- ⛔ **Never run `git add -A` / `git add .` / `git commit -a` in this repo.**
  `pwa-shell/config.js` holds the live `/exec` URL as a local-only edit over a
  committed placeholder. Commit by naming files. Details in `HANDOFF.md`.
- 🔑 **The Gemini key is NOT on disk.** From v3.2 it is the Script Property
  `GEMINI_API_KEY` (editor → Project Settings), and `Code.gs` has no key line, so a
  paste can't wipe it. **Live since 2026-09-21** (the property sits next to the
  PHOTO_/CARD_/CHECKLIST_FOLDER_ID properties — never delete those). Only a rollback to
  v3.0/v3.1 needs the key retyped into the editor. Never put a key in any file.
- ⚠ **Check what is live before debugging a live symptom.** **v3.3 was deployed
  2026-09-21** (one bundle from v3.0: bills without the forced JSON format, checklist
  retired, key in Script Properties); the June-PDF and single-bill proofs are still open —
  see HANDOFF.md "Deployment state". **Ctrl+U on `/exec` does NOT show the version** — that
  page is Google's wrapper; the `Index.html` line-6 marker lives in the app's frame
  (right-click → View frame source, unproven). Use a visible difference plus what Tony
  pastes from the editor. A "done" once turned out to be v2.8: ask Tony to paste, not
  describe. The link is company-domain (`/a/macros/…`): anonymous fetches and Claude's
  browser only get a Google sign-in page. Still bump the `Index.html` marker on changes.
- 📐 **Rows are written by POSITION.** Adding/moving a column in `HEADERS` means the
  live sheet must get the same column inserted at the same spot. `checkHeaders_`
  refuses mismatched writes; the office has hand-renamed some headers, so read the
  LIVE header row before adding an anchor.
- Deploying = re-paste **BOTH** `Code.gs` and `Index.html` (before v3.2: also retype
  the key), then **Deploy a NEW version**. Saving alone changes nothing on the live link.

## Commands (these exist — don't invent others)
- `npm test` → 91/91 logic checks
- `py tools/bench_gemini.py selftest` → offline check of the model benchmark. Its `bench`
  command SENDS bill photos to Google and spends the daily free quota — ask Tony first.
- `npm run test:frontend` → 27/27 DOM checks (jsdom)
- No build step, no lint step.

## House style
- Windows + PowerShell. Non-developer owner — explain in plain terms, one line.
- Show only what changed; never re-paste whole files into chat.
- Never paste the Gemini key or the `/exec` URL into chat.
- Confirm before deleting, overwriting, or deploying.
