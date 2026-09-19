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

## ☠ One file is deliberately dirty — never `git add -A` in this repo

```
 M pwa-shell/config.js   ← holds the LIVE /exec URL
```

What is **committed** there is a placeholder (`PASTE-YOUR-EXEC-URL-HERE`); what is **on
disk** is the real URL. The secret lives on Tony's PC and never in git.

### ⚠ The Gemini key moved — this changed on 2026-07-26, don't trust older notes

`Code.gs` used to be the second dirty file, holding the live key on disk over a committed
placeholder. **It no longer does.** Tony removed it, and the live key now exists in **one
place only: the Apps Script editor**, typed straight into the deployed web app. Local
`Code.gs` is clean and matches the commit — the `GEMINI_API_KEY` line reads `PASTE-YOUR-GEMINI-KEY-HERE`.

Better (nothing on disk to leak) but it creates a **new trap that will silently kill the
app**:

> Pasting local `Code.gs` into the editor **overwrites the `GEMINI_API_KEY` line with the placeholder** and
> the key is gone. Every read then fails with "Could not read…" on perfectly good photos,
> and nothing else looks wrong.

So the deploy sequence is now **paste `Code.gs` → retype the key on the `GEMINI_API_KEY` line → save**.
Never paste and deploy in one motion. There is no copy of the key on the PC to fall back
on — if the editor's copy is lost, mint a new one at aistudio.google.com.

The permanent fix is still Script Properties (`PropertiesService.getScriptProperties()`),
which removes the retyping step entirely. Offered 2026-07-26, not taken up yet — it's a
code change plus a redeploy, so it needs Tony's go-ahead, not a drive-by edit.

Verified 2026-07-25 — **a key has never been committed. Keep it that way.** To re-check:

```bash
git log -G "AIza[A-Za-z0-9_-]{30,}" --all --oneline
```

Blank output = clean. (It's `-G` with a *pattern*, not `-S` with a literal, on purpose:
a literal key prefix written here would match this very file and the check would flag
itself forever. This pattern only matches a real key.)

- ⛔ Never run `git add -A`, `git add .`, or `git commit -a` here.
- ✅ Commit by naming files: `git add Index.html test/ package.json`
- `Code.gs` is now safe to commit directly — it carries no secret (see above). Still scan
  the staged diff first: `git diff --cached | rg "AIza[A-Za-z0-9_-]{30,}"` should be blank.

`CREW_PIN` (currently a 4-digit default) is in the committed part of `Code.gs`. It's a
speed bump for site staff, not real security — don't treat it as one.

---

## Deployment state — v2.8 live; v2.9 built, not deployed (2026-09-18)

**v2.9 needs a SHEET change before the deploy** — see the v2.9 section: insert 5 columns
at L:P in the live Uploads tab first. Deploying first is safe since v2.9's header guard
(bill uploads are refused with a plain message, nothing scrambled) but no bill lands
until the columns are in.

**Committed and pushed:** everything below, up to `0938039`. `origin/main` matches, and the
only dirty file is `pwa-shell/config.js` (by design — see above).

**Live:** v2.8, confirmed working by Tony on 2026-07-26 after the deploy — a real upload
went through end to end. That covers v2.5 (amber flagged rows on the phone), v2.6 (photo
link on the first line item only), v2.7 (narrowed duplicate scan) and v2.8 (Upload button
in checklist mode). Previous confirmed state was v2.4 (`6d7e3ae`, 2026-07-25).

Don't trust a claim in this section without re-running the check below — it has gone stale
twice by recording an assumption as fact, which is why the wording above says what was
actually observed rather than what was expected to happen.

### How to check what is actually live (don't guess, and don't trust this file)

`Index.html` line 6 is an HTML comment carrying the version, and HtmlService serves
comments through to the browser. So: open the `/exec` URL in a desktop browser, press
**Ctrl+U**, read line 6. That is the only claim about the live version that can't rot.
Nothing else in the app shows a version number on screen.

### The deploy gotcha that has cost time twice

Updating the live app is **not** just saving in the editor:

1. Re-paste **BOTH** `Code.gs` **and** `Index.html` — pasting only one leaves a
   mismatched pair and the symptoms are confusing.
2. **Retype the Gemini key on the `GEMINI_API_KEY` line** (search for it — line numbers move) — pasting `Code.gs` just overwrote it with
   `PASTE-YOUR-GEMINI-KEY-HERE`. Skip this and every read fails on good photos. See the
   key section at the top; this step is new as of 2026-07-26.
3. **Deploy → Manage deployments → edit → Version: New version → Deploy.**
   Skipping this means the `/exec` URL keeps serving the OLD code no matter what you saved.
4. If the new code touches a **new OAuth scope**, the deployed app **hangs on load**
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

## v2.5 (committed in `f0ad803`) — flagged rows now reach the phone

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

## v2.6 (committed in `f0ad803`) — one photo link per upload, not per row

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

## v2.9 (built 2026-09-18, NOT deployed) — vendor contact fields + header guard

**What:** bill mode asks Gemini for 5 more SELLER fields — `msme_id` (Udyam / old Udyog
Aadhaar no.), `phone_1`, `phone_2`, `email`, `address` — written to 5 new columns
**Vendor MSME ID, Vendor Phone 1, Vendor Phone 2, Vendor Email, Vendor Address** at
**L..P, right after Vendor PAN**. Bank Name onwards moves 5 columns right. Both bill
prompts say seller-only (never the billed-to party's details) and "never invent an MSME
number". Card/checklist unchanged. The phone screen is unchanged (it shows name + total).

**The trap this change exposed:** `appendRows_` writes by POSITION and only writes the
header row on an empty sheet. The live "Uploads" tab has a hand-added **Remarks** column
(S) with office notes. Deploying v2.9 without inserting the columns first put the MSME ID
under Bank Name and an IFSC code into Remarks, and still returned `ok:true` (reproduced
by the tester in a mock shaped like the live sheet).

**The guard (`checkHeaders_`, runs inside the lock before every write, all modes):**
refuses the write if the sheet grid has fewer columns than the code writes, or if an
ANCHOR header is out of place — first header + "Error" for every mode, plus Vendor PAN /
Vendor MSME ID / Vendor Address / Bank Name for bills. The phone gets "The sheet's columns
don't match this app version - nothing was written (the photo is saved). "X" should be in
column L…". Photos are saved to Drive before this point, so a refusal loses nothing.

**Why anchors, not an exact header match:** the live sheets were read on 2026-09-18 and
the office has renamed headers by hand — Checklist says **"PC"** (code: "Process
Coordinator"); Card says **"Contact "** and **"Email"** (code: "Landline / Tel",
"Contact Email") with stray tabs/spaces. Positions still line up, so those modes work; an
exact-match guard would have blocked both on day one. Comparison ignores case + spacing.
If you ever add an anchor, check the LIVE header text first, not `HEADERS`.

**Deploy order — the sheet FIRST, then the code:**
1. In "Xtract Invoice Uploads" → Uploads: select columns **L:P** → right-click →
   **Insert 5 columns left**. Type in L1..P1: `Vendor MSME ID`, `Vendor Phone 1`,
   `Vendor Phone 2`, `Vendor Email`, `Vendor Address`. Remarks is now column **X**.
2. Paste `Code.gs` + `Index.html`, retype the key on the `GEMINI_API_KEY` line, Deploy →
   New version. No new OAuth scope (`getMaxColumns` / `getRange` are Spreadsheet calls
   already authorised).
3. Ctrl+U on `/exec` → line 6 must say v2.9.
4. **The proof:** send ONE real bill, then read that row against its headers — the new
   values sit under L..P, Bank Name/IFSC/Total under Q..T, and the old rows' Remarks at X
   are unchanged. "It didn't error" is not the check. If the phone shows the columns
   message, step 1 is wrong — fix the sheet, nothing needs redeploying.

Tests: logic 37→**44** (A5b/A5c fields land in L..P and blank when absent; C13–C17 guard:
unmigrated sheet refused with Remarks untouched, header text typed without inserting
refused, migrated sheet with messy spacing accepted, live-shaped card/checklist not
blocked, narrow grid refused). C11/C12 now count only history reads (r ≥ 2). Frontend 28/28.

**Not done:** the desktop Xtract (Python) shares this prompt/field list and was NOT
updated. Existing rows get blank new columns — nothing back-filled.

---

## v2.8 (`0938039`, live) — Upload works in checklist mode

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
change either file, bump both.

---

## v2.7 (`a0e7749`, live) — duplicate scan reads key columns only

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
