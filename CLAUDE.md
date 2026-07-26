# Xtract Upload — phone bill/checklist/card reader (Google Apps Script)

**Resuming work here? Read `HANDOFF.md` first — it is the pick-up file.**
Self-contained: assume no memory file and no prior chat.

Three things that matter before you touch anything:

- ⛔ **Never run `git add -A` / `git add .` / `git commit -a` in this repo.**
  `pwa-shell/config.js` holds the live `/exec` URL as a local-only edit over a
  committed placeholder. Commit by naming files. Details in `HANDOFF.md`.
- 🔑 **The Gemini key is NOT on disk** (changed 2026-07-26). It lives only in the
  Apps Script editor. Local `Code.gs` line 30 is the placeholder — so **pasting
  `Code.gs` into the editor wipes the live key**; retype it before deploying, or
  every read fails on good photos.
- ⚠ **Check what is live before debugging a live symptom.** Open the `/exec` URL,
  Ctrl+U, read line 6 — that HTML comment carries the version. v2.5 + v2.6 are
  committed (`f0ad803`); **whether they are deployed is unverified** — check, don't assume.
- Deploying = re-paste **BOTH** `Code.gs` and `Index.html`, retype the key, then
  **Deploy a NEW version**. Saving alone changes nothing on the live link.

## Commands (these exist — don't invent others)
- `npm test` → 35/35 logic checks
- `npm run test:frontend` → 23/23 DOM checks (jsdom)
- No build step, no lint step.

## House style
- Windows + PowerShell. Non-developer owner — explain in plain terms, one line.
- Show only what changed; never re-paste whole files into chat.
- Never paste the Gemini key or the `/exec` URL into chat.
- Confirm before deleting, overwriting, or deploying.
