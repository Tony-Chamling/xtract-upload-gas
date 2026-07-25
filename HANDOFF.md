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

## ⚠ v2.4 is committed but NOT deployed

Commit `6d7e3ae` is v2.4. As of 2026-07-25 Tony had **not** re-pasted it into Apps
Script, so **the live link is still running v2.3 behaviour.** Don't debug a live
symptom against v2.4 source until you've confirmed with him which version is deployed.

### The deploy gotcha that has cost time twice

Updating the live app is **not** just saving in the editor:

1. Re-paste **BOTH** `Code.gs` **and** `Index.html` — pasting only one leaves a
   mismatched pair and the symptoms are confusing.
2. **Deploy → Manage deployments → edit → Version: New version → Deploy.**
   Skipping this means the `/exec` URL keeps serving the OLD code no matter what you saved.
3. If the new code touches a **new OAuth scope**, the deployed app **hangs on load**
   until the owner re-authorises it. Open the `/exec` URL yourself once and grant access.
   (Same trap bit the website's GAS backend — it looks like a broken app, it isn't.)

Keep the `/exec` URL stable — it's baked into `pwa-shell/config.js` and the phone
shortcuts. Editing the existing deployment preserves the URL; **creating a new
deployment does not.**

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
20/20 DOM checks via jsdom.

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
