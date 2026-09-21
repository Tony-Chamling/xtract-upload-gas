# Xtract Upload — phone bill/card reader (Google Apps Script)

**Resuming work here? Read `HANDOFF.md` first — it is the pick-up file.**
Self-contained: assume no memory file and no prior chat.

Three things that matter before you touch anything:

- ⛔ **Never run `git add -A` / `git add .` / `git commit -a` in this repo.**
  `pwa-shell/config.js` holds the live `/exec` URL as a local-only edit over a
  committed placeholder. Commit by naming files. Details in `HANDOFF.md`.
- 🔑 **The Gemini key is NOT on disk.** From v3.2 it is the Script Property
  `GEMINI_API_KEY` (editor → Project Settings), and `Code.gs` has no key line, so a
  paste can't wipe it. **Until v3.2 is deployed, the live v3.0 still keeps the key on a
  line in the editor, and pasting any older `Code.gs` wipes it.** The switch-over
  steps are in SETUP.txt "UPDATING TO v3.2". Never put a key in any file.
- ⚠ **Check what is live before debugging a live symptom.** Open the `/exec` URL,
  Ctrl+U, read line 6 — that HTML comment carries the version. **v3.0 is live
  (deployed 2026-09-19); on 2026-09-21 a real 15-bill PDF came back as 1 bill — the
  forced JSON format, fixed in v3.3. v3.1, v3.2, v3.3 are built, not deployed** — see
  HANDOFF.md "Deployment state". A
  "done" from the editor once turned out to be v2.8: ask Tony to paste, not describe.
  The link is a company-domain
  (`/a/macros/…`) link: an anonymous fetch only gets a Google sign-in page, so this check
  needs Tony's browser. Bump that marker in `Index.html` whenever you change either file,
  or this check silently rots.
- 📐 **Rows are written by POSITION.** Adding/moving a column in `HEADERS` means the
  live sheet must get the same column inserted at the same spot. `checkHeaders_`
  refuses mismatched writes; the office has hand-renamed some headers, so read the
  LIVE header row before adding an anchor.
- Deploying = re-paste **BOTH** `Code.gs` and `Index.html` (before v3.2: also retype
  the key), then **Deploy a NEW version**. Saving alone changes nothing on the live link.

## Commands (these exist — don't invent others)
- `npm test` → 85/85 logic checks
- `py tools/bench_gemini.py selftest` → offline check of the model benchmark. Its `bench`
  command SENDS bill photos to Google and spends the daily free quota — ask Tony first.
- `npm run test:frontend` → 27/27 DOM checks (jsdom)
- No build step, no lint step.

## House style
- Windows + PowerShell. Non-developer owner — explain in plain terms, one line.
- Show only what changed; never re-paste whole files into chat.
- Never paste the Gemini key or the `/exec` URL into chat.
- Confirm before deleting, overwriting, or deploying.
