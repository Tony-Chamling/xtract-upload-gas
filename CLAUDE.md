# Xtract Upload — phone bill/checklist/card reader (Google Apps Script)

**Resuming work here? Read `HANDOFF.md` first — it is the pick-up file.**
Self-contained: assume no memory file and no prior chat.

Three things that matter before you touch anything:

- ⛔ **Never run `git add -A` / `git add .` / `git commit -a` in this repo.**
  `Code.gs` holds a live Gemini API key and `pwa-shell/config.js` holds the live
  `/exec` URL — both are local-only edits sitting on top of committed placeholders.
  Commit by naming files. Details in `HANDOFF.md`.
- ⚠ **Check what is live before debugging a live symptom.** Open the `/exec` URL,
  Ctrl+U, read line 6 — that HTML comment carries the version. As of 2026-07-25 v2.4
  is live and **v2.5 is on disk only** (not committed, not deployed).
- Deploying = re-paste **BOTH** `Code.gs` and `Index.html`, then **Deploy a NEW
  version**. Saving alone changes nothing on the live link.

## Commands (these exist — don't invent others)
- `npm test` → 35/35 logic checks
- `npm run test:frontend` → 23/23 DOM checks (jsdom)
- No build step, no lint step.

## House style
- Windows + PowerShell. Non-developer owner — explain in plain terms, one line.
- Show only what changed; never re-paste whole files into chat.
- Never paste the Gemini key or the `/exec` URL into chat.
- Confirm before deleting, overwriting, or deploying.
