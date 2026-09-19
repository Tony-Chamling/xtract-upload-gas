# HANDOFF archive — proof and history moved out of HANDOFF.md

HANDOFF.md is capped at 500 lines. Sections land here when their RULE no longer
applies or is already carried elsewhere; the history is kept, not deleted.

---

## v2.5 (committed in `f0ad803`) — flagged rows now reach the phone  *(archived 2026-09-19: HANDOFF over 500 lines; rule kept there)*

**The bug:** the v2.3 duplicate guard and the GSTIN/total sanity flags only ever reached
the *sheet*. `markDuplicates_` stamped `"Possible duplicate"` into `rows`, then bill's
`result:` returned a **hardcoded** `status: "Read - review"`, and `finishOne` in
`Index.html` never read `res.status` at all. A site person could photograph the same bill
twice and get a green ✓ both times. The office found out hours later, in a spreadsheet.

That inverts the point of the guard: the person holding the phone is the only one who can
re-shoot a bill whose GSTIN didn't read, or stop a double-send — and they were the one
person not being told.

**The fix**, four small pieces:

- `processUpload_` now passes `rows` into `M.result(list, out, ctx, rows)` — `rows` is
  post-`appendRows_`, so it carries the Status the sheet actually got.
- new `warnFrom_(rows, headers)` collects the non-plain Statuses, `""` when all clean.
- bill and card `result:` return a `warn` field (and bill's `status` is now the real one).
- `Index.html`: a flagged record stays `status: "done"` (**it did save** — amber is "check
  this", not a failure) but gains `q.warn`, rendering an amber `!` tick, an amber row, and
  a result line led by `⚠ <warning>`. The summary title reads "Saved — N needs a check".

Deliberate call: flagged rows still count in the **Saved** stat, because they are saved.
The amber tick and the title are the signal, not a fourth counter.

Tests: `npm test` 35→35 (A5's return-shape pin updated for the new key; C4/C5/C9 now
assert the warning reaches the caller). `npm run test:frontend` 20→**23** (three new DOM
checks on the amber path).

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
