# Xtract Upload v2 — Design Spec

**Date:** 2026-07-14 · **Owner approved:** design 2026-07-14, visual mockup 2026-07-14
**Figma mockup:** https://www.figma.com/design/nVaHT9YsUuQGLUwbmdMJP5 (section "Xtract Upload v2 — dark mint")

## Goal

Enhance the existing, working Xtract Upload app (Google Apps Script + one phone
page) for speed, cost, accuracy, reliability, and a new dark-mint look — and add
a multi-photo queue. No new services, hosting, or accounts. Everything stays in
the owner's Google account.

## What must NOT change (hard constraints)

1. **Bill sheet output is byte-compatible.** Same spreadsheet (`SHEET_ID`), tab
   `Uploads`, exact `HEADERS` array (18 columns, same names, same order), same
   status words (`Read - review`, `ERROR`), same ID format
   (`X-yyMMdd-HHmmss-rr`, multi-bill suffix `-01`, `-02`…), same IST date
   formats. The office relies on this data.
2. **Checklist and Card layouts stay as they are today** (tabs `Checklist Log`,
   `Vendor Directory`, current header arrays). Owner: "good to go".
3. **Config block shape stays:** `GEMINI_API_KEY`, `SHEET_ID`,
   `CHECKLIST_SHEET_ID`, `CARD_SHEET_ID`, `CREW_PIN`, `GEMINI_MODEL` at top of
   Code.gs. Owner re-pastes the key in the same place. Key never committed.
4. **Public function names stay:** `processInvoice`, `processChecklist`,
   `processCard`, `doGet` — same payload `{pin, name, site, b64, mime, filename}`,
   so an old cached phone page still works against the new backend.
5. Photos always saved to Drive **before** the AI call — nothing lost on AI failure.
6. No new OAuth scopes (Sheets + Drive + UrlFetch + LockService/Properties are
   all already-used or scope-free), so publishing the new version must not
   trigger a re-authorization hang.

## Backend (Code.gs) — one shared engine

- A single `MODES` config object (bill / checklist / card), each entry holding:
  sheet-ID resolver, tab name, headers, Gemini prompt, field map, Drive-folder
  property key, ID prefix, and a small "extras" hook for mode-specific row
  fields. One `processUpload_(modeKey, payload)` engine; the three public
  functions become one-line wrappers.
- **One write per row.** Compose the full 18-cell (or N-cell) row array first,
  then write all result rows in a single `getRange(...).setValues(rows)` call.
  No more ~15 `setValue` calls per row. The "Pending row first" pattern is
  dropped (photo in Drive already guarantees nothing is lost); on AI failure a
  single ERROR row is appended, matching today's ERROR-row columns.
- **LockService** (`getScriptLock`, `tryLock(20000)`) around the
  find-last-row-and-write step so two staff submitting at the same moment can't
  interleave rows. Lock failure → friendly retry error.
- **Gemini enforced-JSON:** `generationConfig.responseMimeType =
  "application/json"` plus a `responseSchema` (ARRAY of OBJECT with the mode's
  string fields). `temperature 0`, `thinkingBudget 0`, `maxOutputTokens 8192`,
  same retry ladder [3, 6, 12, 20]s on HTTP 429/503. Model stays
  `gemini-2.5-flash`. The defensive text parser stays as a fallback.
- One `callGemini_(b64, mime, prompt, schema)`; the duplicate
  `callGeminiWithPrompt_` is removed. Helpers (`fmtTotal_`, `pad2_`,
  `resolveSheetId_`, folder getters) are kept/merged.

## Phone page (Index.html) — queue + dark-mint theme

- **Queue:** photos/PDFs append to an in-memory list (`{b64, mime, name, kind,
  status}`); thumbnails with ✕ remove; gallery picker gets `multiple`; camera
  input stays single-shot but each shot appends. Queue works in all three modes.
- **Sending:** strictly sequential (one `google.script.run` at a time — gentle
  on the Gemini free tier). Live tick-list per item: ⏳ sending → ✅ done /
  ❌ failed. Failed items keep their b64 and show a per-item Retry; "Retry
  failed (n)" resends all failures; summary stats (Sent / Failed) at the end.
  Closing the browser mid-queue loses unsent items — accepted limit, stated to
  owner.
- **Theme tokens (from approved Figma):** bg `#1B241F`, surface `#263129`,
  surface2 `#33423A`, mint `#4CDE8D`, ink-on-mint `#0E2418`, coral `#F97066`,
  coral-surface `#3C2B29`, amber `#F5C04E`, amber-surface `#3D3527`,
  mint-surface `#22362B`, text `#F2F6F3`, subtext `#9FB3A8`; cards radius 16,
  pills radius 999; system font stack. Big touch targets (≥48px) for outdoor use.
- Same screens/flow otherwise: one-time PIN/name/site setup (localStorage),
  three mode pills, result screens per mode (bill fields recap, checklist
  Done/Not-Done stats, card company/contact recap).
- **Crash-catcher** (App Forge mandatory): global `window.onerror` +
  `unhandledrejection` → friendly coral box with "Copy details" button.
- All user/AI-derived strings rendered via the existing `esc()`/textContent
  discipline.

## Error handling

- Wrong PIN / no photo → same friendly messages, no sheet write.
- Gemini unreadable/garbage → one ERROR row (Status `ERROR`, reason in `Error`,
  raw reply in `AI Raw`), user told to retry with a clearer photo.
- Network/server failure mid-queue → item marked failed, photo kept, Retry.
- Backend wraps everything in try/catch returning `{ok:false, error}` — never a
  silent crash.

## Verification plan (oracle checks — expected values computed by hand)

Backend at **L2** (logic run in Node with mocked `SpreadsheetApp`/`UrlFetchApp`/
`Utilities`/`LockService`/`DriveApp`); phone page at **L3** (real browser,
simulated `google.script.run`). Shipped as `test_xtract.js`.

1. `fmtTotal_("₹ 12,345.6")` → `"12,345.60"`; `fmtTotal_("149000")` →
   `"1,49,000.00"` (Indian grouping by hand: 1,49,000).
2. Gemini returns 2-bill array → exactly 2 rows; IDs end `-01`, `-02`; both rows
   share one Drive link; each row array length 18; Status cell = `Read - review`.
3. New `HEADERS` === old `HEADERS` (all 18 strings, order included) — regression
   guard for constraint #1. Same for checklist/card header arrays.
4. Wrong PIN → `{ok:false}`, zero sheet writes on the mock.
5. Garbage AI reply (`"sorry..."` no JSON) → exactly one ERROR row; `ok:false`.
6. Two interleaved submissions (mock lock) → each row written by one
   `setValues` call; no cell-level interleaving possible.
7. Request body contains `responseMimeType: "application/json"` and an ARRAY
   `responseSchema`.
8. L3 queue: 3 items, item 2 forced to fail → ticks show 2✓ 1✗ and stats
   "2 Sent / 1 Failed"; Retry resends the **same** b64 (string equality) without
   re-picking; then 3✓. Crash-catcher: thrown test error → coral box appears.

## Delivery

- Git checkpoint of current working state **before** any edit (repo exists).
- Owner steps (same as always): paste Code.gs + Index.html into
  script.google.com, fill key/PIN, Deploy → **New version**; 2-minute live test
  checklist provided (send one real bill, one checklist, one card; check all
  three sheets + Drive folders).
- Delivery message states verification levels reached and what they do/don't
  prove (true end-to-end happens at the owner's live test).

## Out of scope (deliberately)

- Offline storage / service workers / PWA manifest (approach 2 — rejected).
- Any change to the three sheets' existing data or the office review workflow.
- New Gemini models, paid tiers, or parallel AI calls.
