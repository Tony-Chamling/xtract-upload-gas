# Xtract Upload — handoff notes

Pick-up file for a fresh Claude session **or a different account**. Self-contained:
assume no memory file, no prior chat.

**Read order:** this file → `SETUP.txt` (the non-coder deploy steps) → `Code.gs`
(grep it, 38 KB) → `Index.html` only if changing the phone UI.

**Owner:** Tony Chamling (non-coder — directs the build, owns the product calls).
**Folder:** `C:\Users\MIS Lakshman\xtract-upload-gas\` — git repo, remote
`github.com/Tony-Chamling/xtract-upload-gas` (private).

**What it is:** site staff photograph a bill on their phone → Google Apps Script web
app → Gemini reads it → a row lands in a Google Sheet. Live v3.3 still shows Bill / Card;
v3.5 (committed, not deployed) is bills only — Card retired 2026-09-22. v3.6 (built, not
deployed) adds a THIRD reader, gemini-3.5-flash-lite — **deploy before 20 Oct 2026**, when
Google Cloud retires 2.5 (the backup).

---

## ☠ One file is deliberately dirty — never `git add -A` in this repo

```
 M pwa-shell/config.js   ← holds the LIVE /exec URL
```

What is **committed** there is a placeholder (`PASTE-YOUR-EXEC-URL-HERE`); what is **on
disk** is the real URL. The secret lives on Tony's PC and never in git.

### 🔑 The Gemini key lives in Script Properties (LIVE since 2026-09-21)

**v3.2 and later:** the key is the Script Property `GEMINI_API_KEY` (editor → Project
Settings → Script Properties). `Code.gs` has **no key line at all**, so pasting it can't wipe
anything, and there is nothing to retype. `geminiKey_()` reads it (trimmed; blank or
`PASTE-YOUR…` = not set). No key → `processUpload_` refuses right after the PIN check,
**before** any Drive save, with "The app's AI key is not set up yet…". The phone keeps
the photo for Retry. `testGeminiKey()` (run from the editor) checks the key against
Google's free model list and never prints it; **v3.6 adds one tiny real read of 2.5**, because a
key from a NEW Google project LISTS 2.5 yet 404s on every read — the list alone said "OK".
**Rotate the key only INSIDE the office project; a new project kills the 2.5 backup.** `hideKey_()` strips the key out of any error
sent to the phone, because a network error can quote the request URL.

**Switched over 2026-09-21** (the property sits next to PHOTO_/CARD_/CHECKLIST_FOLDER_ID —
never delete those). The old trap only returns on a rollback to v3.0/v3.1: those read the
key from a `var GEMINI_API_KEY` line, so it would have to be retyped into the editor.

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

## Deployment state — v3.3 LIVE and PROVEN 2026-09-22 (C2 + C3 passed on the live app)

**Seen live 2026-09-21 (pasted by Tony):** `testGeminiKey` in the editor at 17:56:59 → "OK - the
key works and both reading models are there (gemini-3.6-flash, gemini-2.5-flash)" (key now in
Script Properties next to PHOTO_/CARD_/CHECKLIST_FOLDER_ID); fresh /exec open → NO permission
prompt; app shows only Bill + Card. **2026-09-22 (read from the live sheet):** sheet backed up
("…backup 22 Sep") and cleared; **C2** June PDF 12:44 → 15/15 rows, every invoice no., total,
GSTIN, bank field = backup, no `_model` (3.6), v2.9 vendor fields filled; **C3** 2 new single
bills 14:06/14:08 (Bansal, K.B.N.) clean on 3.6. KAMALA STEELS (17) + ADV AARZOO (1) NOT
re-captured — those rows and all office Remarks live only in the backup. **Found:** all-digit
invoice no. "073" is stored as 73 (Sheets numbers it) → leading zeros lost + dup check misses.

**2026-09-19:** a first "line 6 says v3.0" report was WRONG (editor still held v2.8 — and
line 6 of Ctrl+U is Google's code anyway, see below). v3.0 then went live with the 5 columns
and a **rotated key** (old one exposed in chat; DELETED in AI Studio by Tony 2026-09-22 — the
key in use answered the model list with HTTP 200 afterwards, 53 chars, 3.6 + 2.5). The live
header row was pasted and matched v3.0 in the mock. **Lesson:** ask Tony to PASTE, never to
pick from a multiple-choice "what did you see".

**2026-09-21 real upload — 3.6 DID read on the live key, and the read was BAD (row 35).**
Tony re-sent `VKA DEVELOPERS JUNE BILL.pdf` (Drive: same name, same 638,000 bytes as the
June file that gave 15 correct KAMALA IRON STORES rows on 2.5). Upload `X-260921-104717-79`
at 10:47 IST. Result: **ONE row, not 15.** AI Raw has no `_model` tag (3.6 read it), only
`date`, `invoice_no` and a run-on `vendor_name` ("KAMALA IRON STORES散文 Focus Group string
value check ... strictly."); every other field blank. The run-on guard fired as designed
(re-read once, cut to 100 chars), but: (a) 14 of 15 bills were silently missing, with only
"Check …" shown; (b) the cut name defeated the duplicate check (KIS/26-27/01339 was already
in the sheet from June); (c) the cut keeps junk when the run-on has no line break.
**SOLVED 2026-09-22 — not the app:** the run-on text sat in 7 cells, B–H. B35's edit history
(pasted by Tony): Replaced "21/09/2026 10:47" (the app's own `ctx.when` stamp) with the junk
text — a later hand paste of one cell onto B:H. The app wrote the row correctly. Row 35 is a
test duplicate (those bills are in the sheet from June) — Tony deletes it by hand.

**Cause found 2026-09-21 — it is the FORCED JSON FORMAT, not the model.** Same PDF, sent
from this PC with each version's exact prompt + settings (6 reads, script + JSONL in that
session's scratchpad, not the repo; totals checked against the 15 June rows):

| setup | bills found | totals right | vendor name |
|---|---|---|---|
| v3.0 live: 3.6 @ 1.0 + `responseSchema` (×2) | 1/15, 1/15 | 0/15 | ran on (136, 777 chars), then STOP |
| v2.x: 2.5 @ 0 + `responseSchema` (×2) | 0/15, 0/15 | 0/15 | looped letterhead → MAX_TOKENS, 108 s / 75 s |
| July `c926b8b`: 2.5 @ 0, NO schema, its prompt | **15/15** | **15/15** | clean, 35 s |
| v3.0 prompt: 3.6 @ 1.0, NO schema | **15/15** | **15/15** | clean, 27 s |

`responseMimeType` + `responseSchema` arrived in v2.0 (`b9e5124`, 2026-07-14), so multi-bill
PDFs have probably been broken on EVERY version since then; the office's only multi-bill
uploads (24 June) predate it. **Single bills re-benched without it (same day):** 58 → 77
right, 8/10 → 10/10 totals, and B2's run-on gone — so the schema caused those too. → v3.3.
**Interim rule (one bill per upload) LIFTED 2026-09-22** — C2 passed on the live app.

**Keys:** the bench key (`VendorInvoices\config.txt`) and the live key are in the SAME Google
project — confirmed, they were the same key until the rotation; both desktop `config.txt`
files now hold the new key (tested: models list HTTP 200, 3.6 + 2.5 visible). New AI Studio
keys are 53 chars and do NOT start with `AIza` — don't validate keys by prefix.

**Pushing:** private repo; check via the GitHub API and `git status -sb` (`[ahead N]` = not
pushed). `test/run_l2_v5.js` names two real vendors (K. B. N. Enterprise, MS Paul Enterprise).

**Previous live state:** v2.8, confirmed working by Tony on 2026-07-26 — a real upload went
through end to end (covers v2.5 amber flags, v2.6 photo link on first line item, v2.7
narrowed duplicate scan, v2.8 Upload button in checklist mode). Before that, v2.4
(`6d7e3ae`, 2026-07-25). **Rolling back:** from v3.3 → v3.2 (`b10932f`), no key retype.
Never to v2.8: it has no header guard and writes by position (columns moved in v2.9).

Don't trust a claim in this section without re-running the check below — it has gone stale
twice by recording an assumption as fact, which is why the wording above says what was
actually observed rather than what was expected to happen.

### How to check what is actually live (don't guess, and don't trust this file)

**Ctrl+U on `/exec` does NOT work** (proved 2026-09-21): that page is Google's wrapper — its
line 6 is Google's JS, and Ctrl+F "Xtract Upload v3" finds nothing. The `Index.html` line-6
comment lives inside the app's FRAME: right-click the app → View frame source (not yet seen
working). Reliable today: a visible difference (v3.1+: no Checklist button) + the editor's code.

### The deploy gotcha that has cost time twice

Updating the live app is **not** just saving in the editor:

1. Re-paste **BOTH** `Code.gs` **and** `Index.html` — pasting only one leaves a
   mismatched pair and the symptoms are confusing.
2. **v3.2+: nothing to retype.** The key is in Script Properties. The first v3.2
   deploy needs the one-time switch-over (key section at the top). Before v3.2, pasting
   `Code.gs` wiped the key line and it had to be retyped.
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

## v2.5 (`f0ad803`) — flagged rows reach the phone  *(proof in HANDOFF-ARCHIVE.md)*

**Rule:** any Status other than plain "Read - review" / "New - review" goes back to the
phone as `warn` (`warnFrom_`) and shows as an amber `!` tick. The record still counts as
**Saved** (it did save; amber means "check this"). The person holding the phone is the only
one who can re-shoot a bill or stop a double-send, so they must be told, not just the sheet.

---

## v2.6 + v2.7 — rules kept here, proof in HANDOFF-ARCHIVE.md

- **Photo link on the FIRST line item only** (`(n === 0) ? ctx.photoLink : ""`);
  `errorRow:` builders always keep it. An upload's rows stay tied by the ID prefix
  (`X-…-01/-02`), and the duplicate guard never keys on the link.
- **Duplicate scan reads only the key-column span, but FULL history.** Never add a
  row cap — losing year-old duplicates is a product call, not a tuning knob. C11/C12
  pin the read's width (C5/C9 pass either way).
- **Don't split the engine into one script per sheet** — ~0 s gained for three
  deployments, URLs and keys. The Gemini call is ~60% of an upload; photo shrink,
  `thinkingBudget: 0`, one request and one `setValues` are already done.

---

## v3.6 (built 2026-09-24, NOT deployed — deploy before 20 Oct) — a third reader

**Why:** Gemini changelog 18 Sep 2026 closed the 2.5 models to new projects; Google Cloud's
lifecycle table retires gemini-2.5-flash **20 Oct 2026** (the Gemini API page says "no date",
but 2.0-flash died on both pages' same day). 3.6 answered 503 "high demand" for days (22–24
Sep), so the live app was leaning on 2.5 — which is going. Cloud names 3.5-flash-lite as 2.5's
replacement (lifecycle to Jul 2027).
**What:** `BILL_AI.models` = [3.6, 2.5, `GEMINI_LAST_RESORT` = gemini-3.5-flash-lite].
- `thinkingFor_` / `withThinking_`: 3.6 + 2.5 keep `thinkingBudget: 0` byte for byte;
  3.5-lite gets `thinkingLevel: "minimal"` — it answers `thinkingBudget: 0` with **HTTP 400**,
  which `callModel_` treats as unfixable, so a plain name swap would fail EVERY read.
- Every row 3.5-lite reads = Status **"Check total"** (+ phone warning). Bench (5 bills × 2 +
  June PDF, `--test-key`): 74/80 fields, 9/10 totals, PDF 15/15 bills + totals. Its one bad
  total dropped the decimal (131422.00 → 13142200): the prompt says "digits only" and a decimal
  point is not a digit. **Not fixed in the prompt** — that needs a 3.6 re-bench, impossible
  while 3.6 503s. PARKED: reword to "digits and one decimal point", bench on 3.6 + 2.5 + 3.5-lite.
- `modelOut_` replaces `mainOut_`: ANY model that fails is skipped for the rest of the upload
  (tester: a busy 2.5 replayed its 41 s ladder per retry — 164 s asleep in one upload).
- A mix of "out for the day" + another failure now says so in plain words (was raw Google JSON).
- `testGeminiKey`: all three listed + one real 2.5 read (see the key section above).
**Tests:** logic 81 → **88** (E4/E20 for three models; E21–E25; G9/G10 updated; G12–G13). DOM 25/25.
7 deliberate mutations, all caught. Tester round 1: ship with caveats → both fixed; round 2: see
the commit. **Deploy:** re-paste BOTH files, Deploy NEW version (no new scope, no sheet change),
then run `testGeminiKey` from the editor — expect "OK … really reads for this key."

## v3.5 (built 2026-09-22; committed 2026-09-24, NOT deployed) — card mode retired

**Why:** Tony, 2026-09-22: "Remove the Cards" → Card mode (bet: one sitting; 3 cards ever,
all his July tests, no office use in 2 months). **What:** bills only. `processCard` is a stub
(`retiredMode_`, like `processChecklist`) that answers an old cached page and saves nothing.
Gone: CARD_* constants, card mode, `LEGACY_AI`, and `arraySchema_` + the forced-format branch
in `callGemini_` (only cards still used it); the Bill/Card switch row and `setMode` in
`Index.html`. Untouched: "Vendor Database" sheet, card photos, `CARD_FOLDER_ID` property.
**Tests:** logic 91 → **81** (15 card tests gone; B7/B10/G4/H2 moved onto bills; section I =
retirement; tester: E20 re-adds "both models failed", E19 covered it via cards); DOM 27 → **25**
(card flows re-run as a 2-page bill); 11/11 breaks caught. **Deploy:** SETUP "UPDATING TO v3.5".
**Veteran: signed off WITH CONDITIONS** (F-A: the retired-mode stub is only unit-tested — never
seen on a real stale phone, for v3.1 either). After deploy Tony pastes: no mode row; one bill's
row; and, if any phone still shows the old page, what tapping Card shows (else say none).
**v3.4 DROPPED before deploy** (`6395a3a`, cards → "Vendor Directory" tab of the bills file;
tester clean, veteran held on timing): Tony removed cards instead. Details in git history.

## v3.3 (LIVE 2026-09-21 ~18:00; C2/C3 pending) — bills read without the forced JSON format

**What:** `BILL_AI.schema = false` → `callGemini_` leaves out `responseMimeType` +
`responseSchema` for bills (main model, backup, run-on re-read and OCR rescue all go
through it). Cards keep both (`LEGACY_AI` has no `schema` key → still forced) — not
benchmarked free-form. The prompt already asks for a JSON array and `parseInvoices_`
already strips fences / salvages objects, so nothing else changed: same prompt (checked
identical to v3.0's), columns, permissions. Evidence table: "Deployment state" above.
**Why the bench missed it:** the 2026-09-19 bench had 5 SINGLE bills; the failure only
shows on a multi-bill file. Any future model/format bench must include
`D:\Download\VKA DEVELOPERS JUNE BILL.pdf` (15 bills; truth = the 15 June KAMALA IRON
STORES rows in the sheet). `bench_gemini.py bench --no-schema` mirrors v3.3 for bills.
**Speed:** single bills median 5.4 s → 7.4 s, one 118 s read with a normal-length reply
(Google-side; the same bill took 23 s the run before). Watch for it; not a blocker.
**2.5 BACKUP benched free-form 2026-09-24** (v3.3 prompt `5922b98`, 2.5 @ 1.0, budget 0, no
schema, 1 run): 5 single bills **38/40 right, 5/5 totals**, 0 run-ons, median 7.1 s (max 42 s);
June PDF **15/15 bills, 15/15 totals**, 46 s. Same as 3.6 free-form (77/80 over 2 runs, 10/10) —
the old "2.5 far worse" (10–21/80) was the forced format, not the model. If 3.6 keeps 503-ing,
the backup reads just as well: **no code change needed.** Script + JSONL in that session's scratchpad.
**⚠ 2.5-flash is CLOSED to NEW Google projects** (404 "no longer available to new users", while
the models list still shows it). The backup works only because the key's project is old: rotate
the key INSIDE the same project, never to a new project/account, or the backup silently dies.
**3.x benches can run off the office allowance:** `bench_gemini.py --test-key bench|probe ...` reads
`GEMINI_TEST_KEY=` from `VendorInvoices\config.txt` (Tony's second Google account, its own
project). It refuses 2.x models up front; bench 2.5 on the office key.
**Tester round 1 SHOULD-FIX, fixed:** free-form prose can hold a `{...}` aside; salvage made
it a blank FIRST row (phone showed it). `isRecord_`: ≥1 field key, names compared loosely so a
re-cased bill stays a LOUD flagged row, never silently dropped (round 2 note; H7–H10).
**Tests:** logic 75 → **85** (section H, `test/run_l2_v8.js`; B1 now pins CARDS). 6/6 breaks caught.
**Tester rounds 2+3 clean. Veteran (2026-09-21): signed off WITH CONDITIONS** — the 15/15 came
via urllib from this PC, not UrlFetchApp (ledger F-E; bench missed multi-bill = F-J). Tony pastes:
C1 live version (DONE 2026-09-21 as "no Checklist button" — Ctrl+U can't show it) · C2 June PDF
via the LIVE app → 15 new rows ("Possible duplicate"; delete them) · C3 one single bill + AI Raw.
**Tony chose ONE bundled deploy** v3.0 → v3.3 (veteran's advice; its "not separable" reason was
wrong — git has `14b070c` v3.1, `b10932f` v3.2 — but each change fails loudly). Rollback = v3.2.

## v3.2 (built 2026-09-19; LIVE 2026-09-21 inside the v3.3 bundle) — Gemini key in Script Properties

**Why:** every deploy, pasting `Code.gs` wiped the key line, and forgetting to retype it
made every read fail on good photos. **What:** see the key section at the top. Server only.
Deployed in the v3.0 → v3.3 bundle (Tony's choice, veteran's advice), not on its own.
**Tester round 1: no BLOCKING.** SHOULD-FIX "`testGeminiKey` has no PIN check" was
**accepted as a known exposure, not fixed.** Anyone with the page can call it: they learn
whether the key works, its length and the model list, never the key, and each call spends
one of the account's UrlFetch calls. A PIN gate would also stop the owner running it from
the editor, and telling the editor apart from the page needs a new OAuth scope (the hang
trap). `processInvoice` behind a committed 4-digit PIN is the bigger door anyway.
**Veteran: NOT signed off yet: 4 conditions, each closed only by Tony PASTING the evidence.**
Ledger F-J/F-C: the 75 tests run against a Script Properties mock written by the same author
as `geminiKey_()`, so they prove the logic hangs together, not real Apps Script behaviour.
F-E: the new-permission hang. **C1 DONE** (testGeminiKey OK 17:56:59, 2026-09-21) · **C2 DONE**
(fresh /exec: no consent screen) · **C3 DONE** (no Checklist button) · **C4** = v3.3's C3, pending.
**Refused (no-gos of the bet):** moving `CREW_PIN` to properties (pasting doesn't wipe it:
the real PIN is the committed value), sending the key in a header instead of the URL, any
prompt / model / column / UI change. **Tests:** logic 64 → **75** (G1–G11);
`gas_mocks.js` now seeds a test key. 7/7 deliberate breaks caught. DOM 27/27.

---

## v3.1 (LIVE 2026-09-21 inside the v3.3 bundle) — checklist mode retired

**Why:** Tony, 2026-09-19: "We are not feeding the checklist any more. Please remove the
codes." **What:** the phone shows Bill and Card only; `setMode` ignores an unknown mode;
Code.gs drops `CHECKLIST_*`, `MODES.checklist` and the unused `ctx.dateStr`;
`processChecklist` stays as a 3-line stub that returns "Checklist upload has been retired…"
and saves / reads / writes nothing — so a phone still showing an OLD page gets a plain answer
instead of "Script function not found". **Untouched on purpose (no-go):** the Checklist Google
Sheet, its rows and the "Xtract Checklist Photos" Drive folder — delete them only on Tony's
say-so. Bills and cards unchanged. **Deploy:** paste BOTH files, retype the key, New version;
no sheet change. Line 6 must say v3.1.
**Tests:** logic 63 → **64** (A9 + E15 removed; F1 modes = bill+card, F2 stub saves nothing,
F3 "Bill / Card" wording); DOM 28 → **27** (3 checklist tests out; "only Bill and Card
buttons" + "unknown mode ignored" in). 5/5 deliberate breaks caught.
**Tester round 3:** no BLOCKING. Its SHOULD-FIX ("'— photos kept' falsely claims the stub
saved the photo") was **refused**: on the phone "photos kept" means kept ON THE PHONE for
Retry — "Connection failed — photos kept" (nothing reached the server) and "Failed ones kept
their photos. Tap Retry." prove the meaning. Only an OLD page can reach the stub anyway.
**Veteran: signed off WITH CONDITIONS (don't stack two unproven changes — a deploy rule,
not ledger F-B, which is "the measurement corrupts its own baseline"; corrected 2026-09-19).**
Deploy v3.1 only AFTER v3.0 is proven live: Tony pastes a real bill's row whose AI Raw has
NO `_model` tag (3.6 read it — possible only after the daily reset, since the bench used
that day's 3.6 allowance). Then deploy v3.1: Ctrl+U line 6 = v3.1, and one more real bill,
pasted, as ONE observation.

---

## v3.0 (pasted + deployed 2026-09-19, real-bill proof pending) — bills on Gemini 3.6 + backup model + vendor run-on guard

**What — BILL mode only:** `BILL_AI` = `gemini-3.6-flash` with `gemini-2.5-flash` as
backup, temperature 1.0 on EVERY try (was 0 → 0.4 → 0.8). **Checklist and card modes are
unchanged** (`LEGACY_AI` = 2.5, 0 → 0.4 → 0.8 ladder, 0.2 rescue): they were never
benchmarked on 3.6, have no run-on guard, and would share the bills' 20-a-day allowance.
Move them only after their own benchmark. Each mode picks its settings via `M.ai`.
The ONE deliberate change for checklists/cards: a daily-cap 429 now shows the plain
"limit used up - photo saved" message at once, instead of 41 s of waits and raw Google
JSON. Every other path (503 / per-minute 429 / 404 / 403) is byte-for-byte v2.9 (E19).
Carries v2.9, so deploy with the v2.9 steps below (sheet columns FIRST); afterwards
Ctrl+U line 6 must say **v3.0**.

**Why — benchmark** (`tools/bench_gemini.py`, 5 bills Tony verified × 2 runs, the phone
app's exact v2.9 prompt, scored on the row the office would keep):

| config | fields right /80 | totals | replies looped to MAX_TOKENS | median s |
|---|---|---|---|---|
| 2.5 @ temp 0 — **LIVE today** | 10 | 2/10 | 8/10 | 68 |
| 2.5 @ temp 1.0 | 21 | 3/10 | 6/10 | 80 |
| 3.6 @ temp 0 | 48 | 6/9 (1 × 503) | 1 | 4.4 |
| **3.6 @ temp 1.0 — v3.0** | **58** | **8/10** | **0** | **5.4** |

Pre-registered rule (strictly more fields, no bill's total right fewer times than 2.5,
median ≤ 2× 2.5's): 3.6 @ 1.0 **PASS**; 3.6 @ 0 **FAIL** (lost bill B1's total both runs).
Google's Gemini 3 page says keep temperature at 1.0 — "below 1.0 may lead to … looping".
**Live-app warning:** on these bills today's 2.5 at temp 0 ran 8 of 10 reads into a
16,000-token loop (67–111 s each). If the office often sees "The photo was too long or
dense", that is this, not the photos.

**The free-tier quota shaped the design.** 3.6 Flash free tier = **20 requests/day per
Google project** (live 429 quotaId `GenerateRequestsPerDayPerProjectPerModel-FreeTier`),
reset at midnight Pacific = 12:30 IST (Mar–Nov) / 1:30 IST (Nov–Mar). Every retry counts.
Office volume is under 15 bills/day and billing stays OFF (both Tony, 2026-09-19). So:
- a PerDay 429 switches to the backup at once (no 41 s of waits) and the rest of that
  upload stays on it; a 429/503 that outlasts the 3/6/12/20 s waits, or a 404 (model
  retired), also goes to the backup; 403/400 still throw — a backup can't fix a bad key;
- both models out for the day → the phone says "The free daily AI reading limit is used
  up - the photo is saved. Send it again after 1:30 pm";
- rows the backup read carry `"_model":"gemini-2.5-flash"` in AI Raw.
- ⚠ **Benchmarks spend the same quota** if `VendorInvoices/config.txt`'s key sits in the
  same Google project as the live key. Run `bench_gemini.py` after office hours.

**The vendor run-on guard.** The one misread 3.6 still makes: `vendor_name` runs on into
the letterhead (452 and 2,191 chars seen; once it echoed the prompt's own field text) and
the other fields come back blank. Any object with a vendor name over `VENDOR_MAX` = 100
chars (real names seen ≤ ~60) → the bill is re-read **once**. Runs on again → the read is
kept, the name cut to its first line (≤ 100 chars), the row flagged **Check vendor** (amber
on the phone). Better than an ERROR row. Why only once: bill B2 ran on in BOTH bench runs,
so a run-on tends to repeat, and 3 tries would cost 15 × (0.8 + 0.2 × 3) = 21 requests on a
15-bill day — over the free 20. With one re-read: 15 × 1.2 = 18.

**Tried and NOT shipped:** a reworded `vendor_name` prompt — fixed one bill, broke another,
quota cut the run at 7 calls; inconclusive. Schema `maxLength` on strings — the API accepts
it but ignores it (2,106 chars came back under a cap of 40, live probe 2026-09-19).

**Tester round 1 (2026-09-19):** BLOCKING — one global model had moved checklists and cards
to 3.6 too (card run-ons would land unflagged in the Vendor Directory) → fixed by the
bills-only scope above. SHOULD-FIX — 3 tries on a run-on could burst the 20/day → fixed,
one re-read. **Refused:** "re-read run-ons on 2.5 instead" — every one of 2.5's 8 looped
bench replies was stuck inside `vendor_name`; 2.5 has the same failure, worse.
**Also not done:** a daily request counter the office can see (the `_model` tag in AI Raw
is the signal that 3.6's allowance ran out that day).

**Tester round 2:** no BLOCKING or SHOULD-FIX; confirmed card/checklist on the v2.9 path
and no `mainOut_` leak from a bill into a card read in one execution.

**Tests:** logic 44 → **63** (E1–E19). D1/D2 were changed on purpose: they pinned the old
rising temperatures for bills. 14/14 deliberate code breaks caught by the suite. Frontend 28/28.
**Not proven yet:** a real Apps Script run and a real quota-out day — the first deployed
day proves those. **Deploy proof:** after the v2.9 steps, send one real bill; its AI Raw
has NO `_model` tag (3.6 read it) — unless 3.6's quota is already out that day.

**Veteran: signed off WITH CONDITIONS (2026-09-19).** Ledger F-J — the 429 body shape
(`PerDay`) and the 20/day number came from OUR probes (urllib from this PC), not from
UrlFetchApp inside Apps Script; F-E — 63/63 runs in mocked Apps Script. Conditions:
(1) the one-real-bill check above — **OPEN**: the 2026-09-19 test bill was read by the
backup, so a 3.6 read on the live key is still unseen; (2) when 3.6's allowance runs out,
the next bill lands with `"_model":"gemini-2.5-flash"` in AI Raw — not an ERROR row —
**SEEN 2026-09-19** (Tony's test bill; cause of the switch not visible); (3) treat "20/day"
as a hypothesis until seen live for 2–3 days — **OPEN**. The 5-bills × 2-runs benchmark is small —
no ledger precedent either way; re-bench on more bills if 3.6 disappoints in real use.

---

## v2.9 (built 2026-09-18; went live inside v3.0 on 2026-09-19) — vendor contact fields + header guard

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
3. Ctrl+U on `/exec` → line 6 must say v3.0 (v2.9 alone was never deployed).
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

*(v2.8 — Upload in checklist mode — moved to `HANDOFF-ARCHIVE.md`: checklist mode is retired.)*

---

## Architecture

| Piece | File | Notes |
|---|---|---|
| Server | `Code.gs` | Apps Script. `doGet()` serves the UI; `processInvoice()` is the client entry point, into `processUpload_()`. `processChecklist()` (v3.1) and `processCard()` (v3.5) are retired stubs |
| Phone UI | `Index.html` (27 KB) | single page, inline everything; queue + retry + progress |
| App shell | `pwa-shell/` | wraps `/exec` so it installs like an app. LIVE 2026-09-23: https://xtract-vksg.mis-8d5.workers.dev (Cloudflare Worker, direct upload). Re-deploy = upload the 6 files (NOT the README) zipped with index.html at the zip root; same URL = phones need no reinstall. `config.js` holds the real /exec link (public once uploaded) |
| Tests | `test/` | `run_l2*.js` logic tests + `run_l3_dom.js` DOM tests (jsdom) |
| Launchers | `Start Xtract Upload.bat`, `Make Desktop Icon.bat` | desktop shortcuts, `xtract.ico` |

**Bills only (v3.5).** One sheet (`SHEET_ID`), tab "Uploads"; layout is `HEADERS` in
`Code.gs`, who/when/status first, deliberately. The old Checklist sheet (retired v3.1) and the
"Vendor Database" card sheet (retired v3.5) still exist, untouched. `MODES` keeps its shape so a
future mode is one entry, but don't add one without a new shape-first bet.

**Model:** `BILL_AI` (3.6 at temp 1.0, 2.5 backup; see v3.0), no forced format (v3.3). The prompts
(`PROMPT`, `BILL_MERGE_PROMPT`) are tuned against real Indian GST bills; the rules in
them ("total is never a phone number/pincode/GSTIN", "PAN derives from GSTIN chars
3–12", "one object per SEPARATE bill") are each there because it got it wrong once.
**Don't casually reword the prompts** — re-run the tests if you do.

---

## v2.4 and earlier — proof in HANDOFF-ARCHIVE.md

Recitation retry ladder (cards 0/0.4/0.8; bills 1.0 since v3.0), Drive-OCR rescue
(`tryOcrRescue_`), `CONCURRENCY = 2`, duplicate guard, GSTIN/total flags, `safeCell_`.

---

## Tests — they exist, use them

```bash
npm test
```
81/81 logic checks (`run_l2.js --v2 … --v9`); DOM 25/25.

```bash
npm run test:frontend
```
25/25 DOM checks via jsdom.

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
- Claude can push again (proven 2026-09-07). Say what would be published first, and
  check the result against the GitHub API, not the command's output.
- Never write file contents into chat; edit files, report only what changed.
- **Never paste the Gemini key or the `/exec` URL into chat.**
- Tony green-lights explicitly ("green flag", "go"). A bare "ok" or "sure" is
  acknowledgement, **not** authorization to deploy, publish or delete.
