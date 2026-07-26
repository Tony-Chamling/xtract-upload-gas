# Xtract Upload — handoff notes

Pick-up file for a fresh Claude session **or a different account**. Self-contained:
assume no memory file, no prior chat.

**Read order:** this file → `SETUP.txt` (the non-coder deploy steps) → `Code.gs`
(grep it, 38 KB) → `Index.html` only if changing the phone UI.

**Owner:** Tony Chamling (non-coder — directs the build, owns the product calls).
**Folder:** `C:\Users\MIS Lakshman\xtract-upload-gas\` — git repo, remote
`github.com/Tony-Chamling/xtract-upload-gas` (private).

**What it is:** site staff photograph a bill on their phone → Google Apps Script web
app → Gemini reads it → a row lands in a Google Sheet. Three modes in one app
(Bill / Checklist / Card), each writing to its **own** Sheet.

---

## ☠ Two files are deliberately dirty — never `git add -A` in this repo

```
 M Code.gs               ← holds the LIVE Gemini API key
 M pwa-shell/config.js   ← holds the LIVE /exec URL
```

What is **committed** in both files is a placeholder
(`PASTE-YOUR-GEMINI-KEY-HERE`, `PASTE-YOUR-EXEC-URL-HERE`). What is **on disk** is the
real value. That is the design: the secret lives on Tony's PC and never in git.

Verified 2026-07-25 — **a key has never been committed. Keep it that way.** To re-check:

```bash
git log -G "AIza[A-Za-z0-9_-]{30,}" --all --oneline
```

Blank output = clean. (It's `-G` with a *pattern*, not `-S` with a literal, on purpose:
a literal key prefix written here would match this very file and the check would flag
itself forever. This pattern only matches a real key.)

- ⛔ Never run `git add -A`, `git add .`, or `git commit -a` here.
- ✅ Commit by naming files: `git add Index.html test/ package.json`
- If `Code.gs` logic genuinely changed and must be committed, revert the key line to the
  placeholder first, commit, then paste the real key back. Ask Tony — don't do it silently.
- Permanent fix, if it ever gets committed by accident: move the key to Apps Script
  **Script Properties** (`PropertiesService.getScriptProperties()`) so the file carries no
  secret. That's a code change + redeploy, so it needs Tony's go-ahead, not a drive-by edit.

`CREW_PIN` (currently a 4-digit default) is in the committed part of `Code.gs`. It's a
speed bump for site staff, not real security — don't treat it as one.

---

## ⚠ Deployment state — v2.4 is live, v2.5 is NOT

2026-07-25: Tony pasted the editor's `Code.gs` and `Index.html` back into a session and
both matched commit `6d7e3ae` exactly (23 functions each, same v2.4 markers). **v2.4 is
what the `/exec` link serves.** The older "v2.4 is committed but NOT deployed" warning
that used to sit here was stale — it had outlived the deploy by days and was actively
misleading. Don't trust a claim in this section without re-running the check below.

**v2.5 (the flagged-row warning, see below) is on disk only — not committed, not deployed.**

### How to check what is actually live (don't guess, and don't trust this file)

`Index.html` line 6 is an HTML comment carrying the version, and HtmlService serves
comments through to the browser. So: open the `/exec` URL in a desktop browser, press
**Ctrl+U**, read line 6. That is the only claim about the live version that can't rot.
Nothing else in the app shows a version number on screen.

### The deploy gotcha that has cost time twice

Updating the live app is **not** just saving in the editor:

1. Re-paste **BOTH** `Code.gs` **and** `Index.html` — pasting only one leaves a
   mismatched pair and the symptoms are confusing.
2. **Deploy → Manage deployments → edit → Version: New version → Deploy.**
   Skipping this means the `/exec` URL keeps serving the OLD code no matter what you saved.
3. If the new code touches a **new OAuth scope**, the deployed app **hangs on load**
   until the owner re-authorises it. Open the `/exec` URL yourself once and grant access.
   (Same trap bit the website's GAS backend — it looks like a broken app, it isn't.)
   **Checked 2026-07-25: neither v2.4 nor v2.5 needs a new scope.** The OCR rescue lane
   looks like it should (it touches Drive) but it calls the Drive REST API through
   `UrlFetchApp` with `ScriptApp.getOAuthToken()` — and Apps Script infers scopes from
   *service calls*, so it can't see inside a fetch URL and adds nothing. The broad
   `auth/drive` scope the lane relies on was already granted back in v2.3 by
   `DriveApp.createFolder`. No re-auth prompt expected on these deploys.

Keep the `/exec` URL stable — it's baked into `pwa-shell/config.js` and the phone
shortcuts. Editing the existing deployment preserves the URL; **creating a new
deployment does not.** This got sharper once the PWA shell was uploaded to a host:
`config.js` there hard-codes the URL, and `pwa-shell/sw.js` is a service worker that
serves it from cache — so a changed URL breaks every installed shell at once, and the
breakage looks intermittent and per-phone rather than obvious.

---

## v2.5 (on disk, not yet committed or deployed) — flagged rows now reach the phone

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

## v2.6 (on disk, not committed or deployed) — one photo link per upload, not per row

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

### Known perf issue, not yet fixed — read before "optimising the engine"

`markDuplicates_` ([Code.gs:524](Code.gs)) reads **every historical row × every column**
(`getRange(2, 1, lastRow-1, headers.length)`) on every upload, **inside the script lock**.
It gets slower forever, and because `LockService.getScriptLock()` is script-*wide*, a Bill
upload's scan blocks a **Checklist** write even though they are different spreadsheets.

That is the whole of the "the common engine is slow" symptom. **Splitting into three
scripts is the wrong fix** — nothing expensive is shared between the modes, and it would
cost three deployments, three `/exec` URLs and three key rotations. The fix is to narrow
the scan (key columns only, last ~800 rows) so the lock is held ~0.3s instead of seconds.
Not done yet — needs Tony's go-ahead.

---

## Architecture

| Piece | File | Notes |
|---|---|---|
| Server | `Code.gs` (38 KB) | Apps Script. `doGet()` serves the UI; `processInvoice/Checklist/Card()` are the three client entry points, all funnelling into `processUpload_()` |
| Phone UI | `Index.html` (27 KB) | single page, inline everything; queue + retry + progress |
| App shell | `pwa-shell/` | wraps the `/exec` URL so it opens like an app; `config.js` is the one file to edit |
| Tests | `test/` | `run_l2*.js` logic tests + `run_l3_dom.js` DOM tests (jsdom) |
| Launchers | `Start Xtract Upload.bat`, `Make Desktop Icon.bat` | desktop shortcuts, `xtract.ico` |

**Three Sheets, one app** — `SHEET_ID` (Bill), `CHECKLIST_SHEET_ID`, `CARD_SHEET_ID`,
resolved per-mode by `resolveSheetId_()`. A blank ID falls back to the Bills sheet so
nothing crashes, but **the plan is three separate sheets** — don't "simplify" to one.
Bills tab layout is `HEADERS` in `Code.gs`, who/when/status first, deliberately.

**Model:** `gemini-2.5-flash` — cheap and handles handwriting. The prompts
(`PROMPT`, `BILL_MERGE_PROMPT`) are tuned against real Indian GST bills; the rules in
them ("total is never a phone number/pincode/GSTIN", "PAN derives from GSTIN chars
3–12", "one object per SEPARATE bill") are each there because it got it wrong once.
**Don't casually reword the prompts** — re-run the tests if you do.

---

## What v2.4 added

- **Recitation auto-retry ladder** — Gemini sometimes refuses with a recitation block.
  Retries with rising temperature (0 → 0.4 → 0.8) instead of failing the upload.
- **Drive-OCR rescue lane** (`tryOcrRescue_` / `driveOcrText_`) — if the vision read
  fails, the image goes through Drive's OCR and the text is re-parsed.
- **2-at-a-time sending** (`CONCURRENCY = 2`) — was serial; faster without tripping quota.
- Desktop launcher + icon.

Earlier: v2.1 several photos per record (front+back merge), v2.2/2.3 PWA shell,
duplicate guard (`markDuplicates_`), GSTIN checksum + total sanity flags
(`gstinLooksValid_`), `#ERROR`-proof cells (`safeCell_`).

---

## Tests — they exist, use them

```bash
npm test
```
35/35 logic checks (`run_l2.js --v2 --v3 --v4`).

```bash
npm run test:frontend
```
23/23 DOM checks via jsdom.

Tests run **locally in Node** against mocks in `test/gas_mocks.js` — no Google account,
no quota, no live Sheet touched. Run them before handing anything back. `node_modules/`
is gitignored; `npm install` if it's missing.

---

## Gotchas that cost real time

**Building an APK: use [Median.co](https://median.co), NOT AppsGeyser.** AppsGeyser's
output was unusable for this. Median wraps the `/exec` URL properly. The PWA shell is
the free path and works — the APK is only for staff who won't install a web app.

**Gemini returns prose around the JSON** sometimes. `parseJson_` / `parseInvoices_` /
`salvageObjects_` exist to dig the array out. If you see a parse failure, fix the
salvage path — don't add another "reply with only JSON" line to the prompt, that's
already there three times.

**A multi-page PDF is often several separate bills, not one bill.** That distinction is
the whole reason `PROMPT` returns an array and `BILL_MERGE_PROMPT` is a separate
prompt for the "these photos are pages of ONE bill" case. Don't merge them.

---

## Working rules

- Checkpoint-commit before risky changes; the repo is the undo — **but see the
  `git add -A` ban above.**
- **Claude cannot `git push`** (safety classifier) — hand Tony the exact line.
- Never write file contents into chat; edit files, report only what changed.
- **Never paste the Gemini key or the `/exec` URL into chat.**
- Tony green-lights explicitly ("green flag", "go"). A bare "ok" or "sure" is
  acknowledgement, **not** authorization to deploy, publish or delete.
