# HANDOFF archive — proof and history moved out of HANDOFF.md

HANDOFF.md is capped at 500 lines. Sections land here when their RULE no longer
applies or is already carried elsewhere; the history is kept, not deleted.

---

## v2.8 (`0938039`) — Upload works in checklist mode  *(archived 2026-09-19: checklist mode retired in v3.1)*

Checklist mode was camera-only: `setMode` hid `uploadBtn` for that one mode, on the
assumption the coordinator always photographs the paper sheet at EOD. Scans and
gallery shots arrive too, and there was no way to send them. Now the button shows in
all three modes — **frontend only, no server change**; `processChecklist` already
accepted whatever `processUpload_` handed it, PDFs included.

Checklist mode has **no `mergePrompt`** (unlike bill and card), and that is correct:
several checklist pages are more task rows, not one merged record. Selecting several
files still creates one queue item — and therefore one Gemini request — **per file**,
because `pickNew` clears `attachTo`. That is what keeps a dense checklist under the
token cap.

The remaining risk is a **single multi-page PDF**: one file is one request, so all its
pages land in one reply and can hit `maxOutputTokens` (16384). That failure is already
handled — `readFailReason_` maps MAX_TOKENS to "send ONE page at a time" — and the mode
now carries a hint saying so before it happens. Don't "fix" it by raising the cap; the
underlying failure was a repetition loop on a dense sheet, not a genuinely long answer.

Tests: `npm run test:frontend` 23→**28** (button visible in all three modes, the hint,
and two files still making two uploads). Logic 37/37 unchanged — the server never moved.

**Version markers bumped to v2.8 in both files.** v2.6 and v2.7 shipped without touching
`Index.html` line 6, which quietly broke the one live-version check that can't rot. If you
change either file, bump both. *(This rule lives on in CLAUDE.md.)*
