# Xtract Upload — phone bill/checklist/card reader (Google Apps Script)

**Resuming work here? Read `HANDOFF.md` first — it is the pick-up file.**
Self-contained: assume no memory file and no prior chat.

Three things that matter before you touch anything:

- ⛔ **Never run `git add -A` / `git add .` / `git commit -a` in this repo.**
  `pwa-shell/config.js` holds the live `/exec` URL as a local-only edit over a
  committed placeholder. Commit by naming files. Details in `HANDOFF.md`.
- 🔑 **The Gemini key is NOT on disk** (changed 2026-07-26). It lives only in the
  Apps Script editor. Local `Code.gs` has the placeholder on the `GEMINI_API_KEY` line — so **pasting
  `Code.gs` into the editor wipes the live key**; retype it before deploying, or
  every read fails on good photos.
- ⚠ **Check what is live before debugging a live symptom.** Open the `/exec` URL,
  Ctrl+U, read line 6 — that HTML comment carries the version. **v3.0 was pasted and
  deployed 2026-09-19 (columns L:P in); no real bill's row has been SEEN yet; v3.1
  (checklist retired) is built, not deployed** — see HANDOFF.md "Deployment state". A
  "done" from the editor once turned out to be v2.8: ask Tony to paste, not describe.
  The link is a company-domain
  (`/a/macros/…`) link: an anonymous fetch only gets a Google sign-in page, so this check
  needs Tony's browser. Bump that marker in `Index.html` whenever you change either file,
  or this check silently rots.
- 📐 **Rows are written by POSITION.** Adding/moving a column in `HEADERS` means the
  live sheet must get the same column inserted at the same spot. `checkHeaders_`
  refuses mismatched writes; the office has hand-renamed some headers, so read the
  LIVE header row before adding an anchor.
- Deploying = re-paste **BOTH** `Code.gs` and `Index.html`, retype the key, then
  **Deploy a NEW version**. Saving alone changes nothing on the live link.

## Commands (these exist — don't invent others)
- `npm test` → 64/64 logic checks
- `py tools/bench_gemini.py selftest` → offline check of the model benchmark. Its `bench`
  command SENDS bill photos to Google and spends the daily free quota — ask Tony first.
- `npm run test:frontend` → 27/27 DOM checks (jsdom)
- No build step, no lint step.

## House style
- Windows + PowerShell. Non-developer owner — explain in plain terms, one line.
- Show only what changed; never re-paste whole files into chat.
- Never paste the Gemini key or the `/exec` URL into chat.
- Confirm before deleting, overwriting, or deploying.
