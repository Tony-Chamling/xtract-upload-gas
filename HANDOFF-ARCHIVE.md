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

---

## v2.6 (committed in `f0ad803`) — one photo link per upload, not per row  *(archived 2026-09-21: HANDOFF over 500 lines; rules kept there)*

Every row of a multi-line upload used to carry the **same** photo link — 20 line items
meant the same URL in 20 cells. Now only the **first** line item gets it; the rest are
blank. All three `row:` builders already receive `n` (the line-item index), so it is
`(n === 0) ? ctx.photoLink : ""` in each.

`errorRow:` builders **keep** their link unconditionally — an error is always exactly one
row, and that photo is the only thing to go back to.

Safe because rows of one upload are still tied together by their shared ID prefix
(`X-…-01/-02`, `CL-…-01/-02`, `V-…-01/-02`), so nothing loses traceability even if the
sheet is sorted or filtered. `markDuplicates_` keys on Invoice No./Vendor (bill) and
Company/Contact (card) — never on the link — so the duplicate guard is unaffected.

**What this does and doesn't buy:** the sheet gets much lighter and far more readable
(thousands of duplicate hyperlink cells are real weight in Sheets). It does **not**
meaningfully speed up an upload — a URL is a short string, and the round-trip is
dominated by Gemini plus `markDuplicates_`'s full-history read. See the note below.

Tests: `npm test` 35/35 (A6 renamed and inverted — it used to *pin* the shared link;
A9 gained the same assertion for checklist). `npm run test:frontend` 23/23, untouched.

### Why "the common engine is slow" — and why splitting it is the wrong fix

Recurring request: give each of the three sheets its own script. **Don't.** Nothing
expensive is shared between the modes — each request already touches only its own sheet —
so a split buys ~0 seconds while costing three deployments, three `/exec` URLs and three
key rotations. Fixed in v2.7 below instead.

The one real shared cost was `LockService.getScriptLock()`, which is script-*wide*: a Bill
upload's duplicate scan blocked a **Checklist** write even though they are different
spreadsheets. The checklist sheet has no `dup:` config of its own, so it was queueing
behind work it never asked for.

**The immovable ~60%** is the Gemini call, 4–9s. Apps Script has no background jobs, so
there is no way to return to the phone before it finishes. Photo shrinking is already done
client-side (1600px / q0.72 in `Index.html`), `thinkingBudget` is already 0, all photos go
in ONE request, and the write is already a single batched `setValues`. Those levers are
pulled — don't "discover" them again.

Still open if it ever needs to be faster: append via the Sheets REST API instead of
`openById` + `setValues` (~1s), and `CONCURRENCY` 2→4 in `Index.html` (2× on batches, but
only on a paid Gemini tier — free tier is ~10 req/min). Both were offered and not taken up.

---

## v2.7 (`a0e7749`, live) — duplicate scan reads key columns only  *(archived 2026-09-21: HANDOFF over 500 lines; rules kept there)*

`markDuplicates_` read **every historical row × every column** on every upload, inside the
lock. At 3,000 bills × 18 columns that is 54,000 cells pulled to check one invoice number,
and it grew forever.

Now it reads only the span covering the mode's key columns — **bills 2 of 18 columns, cards
5 of 20** (Company Name..Contact Person are not adjacent, so it is a span, not two reads).

**Full history is still scanned, so nothing stops being detected.** An earlier plan to also
cap the scan at the last ~800 rows was dropped precisely because it *would* have lost
coverage — a bill duplicated from a year ago would stop being flagged. Column-narrowing is
a free ~9× on bills with no such trade-off. Don't reintroduce the row cap without deciding
that losing old-duplicate detection is acceptable; that is a product call, not a tuning knob.

`keyOf` gained an `offset` argument because the slice no longer starts at column 1 — pass
`lo` for rows read from the sheet, `0` for newly built rows.

Tests: 37/37 (C11/C12 new). They pin the *width and start column of the read*, not just the
answer, because C5/C9 pass either way — a silent revert to reading every column is invisible
to them. Verified by mutation: restoring the old `getRange` makes exactly C11 and C12 fail.

---

---

## What v2.4 added  *(archived 2026-09-21: HANDOFF over 500 lines; summary kept there)*

- **Recitation auto-retry ladder** — Gemini sometimes refuses with a recitation block.
  Retries (3 tries in all) instead of failing the upload, with rising temperature
  0 → 0.4 → 0.8 — still true for cards; since v3.0 BILLS try at 1.0 every
  time (Gemini 3 loops below 1.0).
- **Drive-OCR rescue lane** (`tryOcrRescue_` / `driveOcrText_`) — if the vision read
  fails, the image goes through Drive's OCR and the text is re-parsed.
- **2-at-a-time sending** (`CONCURRENCY = 2`) — was serial; faster without tripping quota.
- Desktop launcher + icon.

Earlier: v2.1 several photos per record (front+back merge), v2.2/2.3 PWA shell,
duplicate guard (`markDuplicates_`), GSTIN checksum + total sanity flags
(`gstinLooksValid_`), `#ERROR`-proof cells (`safeCell_`).

---
