# Xtract Upload v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Xtract Upload's backend as one shared engine (batched writes, lock, enforced-JSON Gemini) and its phone page as a dark-mint multi-photo queue — with the Bill sheet output byte-compatible.

**Architecture:** Google Apps Script web app (Code.gs backend + Index.html served by `doGet`). Backend: a `MODES` config table + one `processUpload_` engine; three public wrappers keep their names. Frontend: single HTML file, in-memory queue, strictly sequential `google.script.run` sends. Tests: `test/run_l2.js` runs Code.gs inside Node `vm` with mocked GAS globals (L2); `test/make_preview.js` builds a browser preview with a mocked `google.script.run` for real-browser checks (L3).

**Tech Stack:** Google Apps Script (V8, ES5-style), vanilla HTML/CSS/JS, Node 24 (no npm packages) for the test harness, Gemini API `gemini-2.5-flash` via REST.

## Global Constraints (from spec — apply to every task)

- Bill sheet byte-compatible: tab `Uploads`, the exact 18 `HEADERS`, statuses `Read - review` / `ERROR`, IDs `X-yyMMdd-HHmmss-rr` (+`-01`/`-02` when multi), IST formats `dd/MM/yyyy HH:mm`.
- Checklist tab `Checklist Log` (12 headers) and Card tab `Vendor Directory` (20 headers) keep today's exact header arrays.
- Config block shape unchanged: `GEMINI_API_KEY`, `SHEET_ID`, `CHECKLIST_SHEET_ID`, `CARD_SHEET_ID`, `CREW_PIN`, `GEMINI_MODEL`. Never commit a real key (keep `"PASTE-YOUR-GEMINI-KEY-HERE"`; keep the owner's three real sheet IDs exactly as committed in `495abaa`).
- Public API unchanged: `doGet`, `processInvoice(payload)`, `processChecklist(payload)`, `processCard(payload)`; payload `{pin,name,site,b64,mime,filename}`; return shapes exactly — bill `{ok,id,status,count,fields}`, checklist `{ok,id,total,done,notDone}`, card `{ok,id,count,first:{company,person}}`, failure `{ok:false,error}`.
- Photo saved to Drive **before** the Gemini call, in every mode.
- No new OAuth scopes. LockService and PropertiesService need none.
- Theme tokens: bg `#1B241F`, surface `#263129`, surface2 `#33423A`, mint `#4CDE8D`, ink `#0E2418`, coral `#F97066`, coral-surface `#3C2B29`, amber `#F5C04E`, amber-surface `#3D3527`, mint-surface `#22362B`, text `#F2F6F3`, subtext `#9FB3A8`. Cards radius 16px, pills 999px, buttons min-height 52px.
- `Code.gs@495abaa` = `git show 495abaa:Code.gs`. "Verbatim Lx–Ly" means copy those exact lines from it.

---

### Task 1: L2 harness + baseline tests (against the CURRENT Code.gs)

Green baseline before touching anything — these behavior tests must pass on the old code and stay green on the new.

**Files:**
- Create: `test/gas_mocks.js`
- Create: `test/run_l2.js`
- Test: run `node test/run_l2.js` (section A only)

**Interfaces:**
- Produces: `makeEnv()` → `{g, calls, docs, fetchQueue, lock}`; `loadGas(env)` → vm context with all Code.gs top-levels; `geminiOK(arr)`, `gemini503()`; `cell(tab,rowIdx,headerName,headers)`. `run_l2.js` exits 0 all-pass / 1 otherwise; flag `--v2` additionally runs section B (added in Task 2).

- [ ] **Step 1: Write `test/gas_mocks.js`**

```js
// Mocked Google Apps Script globals so Code.gs runs in Node (L2 harness).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

function makeEnv() {
  const calls = { fetch: [], setValue: 0, setValues: 0, appendRow: 0 };
  const lock = { acquired: 0, released: 0, nextTryLock: true };
  const docs = {};            // sheetId -> {getSheetByName, insertSheet, _tabs}
  const fetchQueue = [];      // responses popped by UrlFetchApp.fetch

  function makeTab(name) {
    const rows = [];
    const tab = {
      name, rows,
      getLastRow: () => rows.length,
      setFrozenRows: () => {},
      appendRow: r => { calls.appendRow++; rows.push(r.slice()); },
      getRange: (r, c, nr, nc) => ({
        setValue: v => { calls.setValue++; ensure(r, c); rows[r-1][c-1] = v; },
        setValues: vals => {
          calls.setValues++;
          for (let i = 0; i < vals.length; i++) rows[r-1+i] = vals[i].slice();
        }
      })
    };
    function ensure(r, c) {
      while (rows.length < r) rows.push([]);
      while (rows[r-1].length < c) rows[r-1].push('');
    }
    return tab;
  }
  function makeDoc() {
    const tabs = {};
    return {
      _tabs: tabs,
      getSheetByName: n => tabs[n] || null,
      insertSheet: n => (tabs[n] = makeTab(n))
    };
  }

  const props = {};
  const g = {
    console,
    SpreadsheetApp: { openById: id => (docs[id] = docs[id] || makeDoc()) },
    UrlFetchApp: { fetch: (url, o) => {
      calls.fetch.push({ url, opts: o, payload: JSON.parse(o.payload) });
      if (!fetchQueue.length) throw new Error('mock: fetchQueue empty');
      return fetchQueue.shift();
    } },
    Utilities: {
      base64Decode: s => s,
      newBlob: (d, m, n) => ({ d, m, n }),
      sleep: () => {},
      formatDate: (d, tz, fmt) => fmt === 'yyMMdd-HHmmss' ? '260714-101500'
        : fmt === 'dd/MM/yyyy HH:mm' ? '14/07/2026 10:15'
        : fmt === 'dd/MM/yyyy' ? '14/07/2026' : ('FMT?' + fmt)
    },
    DriveApp: {
      createFolder: n => folder(n),
      getFolderById: id => folder(id)
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] || null,
      setProperty: (k, v) => { props[k] = v; }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { lock.acquired++; return lock.nextTryLock; },
      releaseLock: () => { lock.released++; }
    }) },
    HtmlService: { XFrameOptionsMode: { ALLOWALL: 1 },
      createHtmlOutputFromFile: () => ({ setTitle(){return this;}, addMetaTag(){return this;}, setXFrameOptionsMode(){return this;} }) }
  };
  function folder(n) {
    return { createFile: b => ({ getUrl: () => 'drive://' + (b.n || n) }), getId: () => 'fid-' + n };
  }
  return { g, calls, docs, fetchQueue, lock };
}

function loadGas(env) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const ctx = vm.createContext(env.g);
  vm.runInContext(src, ctx, { filename: 'Code.gs' });
  return ctx;
}
const geminiOK = arr => ({ getResponseCode: () => 200, getContentText: () =>
  JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(arr) }] } }] }) });
const gemini503 = () => ({ getResponseCode: () => 503, getContentText: () => 'busy' });
const cell = (tab, rowIdx, header, headers) => tab.rows[rowIdx][headers.indexOf(header)];

module.exports = { makeEnv, loadGas, geminiOK, gemini503, cell };
```

- [ ] **Step 2: Write `test/run_l2.js` (section A — behavior oracle checks, expected values computed by hand)**

```js
'use strict';
const { makeEnv, loadGas, geminiOK, gemini503, cell } = require('./gas_mocks');
const V2 = process.argv.includes('--v2');
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('PASS', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
}
const eq = (a, b, m) => { if (a !== b) throw new Error((m||'') + ' expected=' + JSON.stringify(b) + ' got=' + JSON.stringify(a)); };
const ok = (v, m) => { if (!v) throw new Error(m || 'expected truthy'); };

const BILL = { date:'11/06/2026', invoice_no:'INV-9', vendor_name:'Tata Steel',
  billed_to:'VK Shah', gstin:'27AAACT2727Q1ZW', pan:'', bank_name:'',
  account_no:'', ifsc:'', total:'1180' };
const PAY = { pin:'1234', name:'Ramesh', site:'Andheri', b64:'B64DATA', mime:'image/jpeg', filename:'b.jpg' };

const H = ['Upload ID','Uploaded At','Uploaded By','Site','Status','Date','Invoice No.',
  'Vendor Name','Billed To','Vendor GSTIN','Vendor PAN','Bank Name','A/c No.','IFSC',
  'Total Invoice Amount','Photo Link','AI Raw','Error'];
const CLH = ['Log ID','Date','Submitted At','Process Coordinator','Task','Owner',
  'Department','Deadline','Status','Photo Link','AI Raw','Error'];
const CDH = ['Vendor ID','Captured At','Captured By','Company Name','Brand / Trade Name',
  'Category','Company Type','Contact Person','Designation','Mobile 1','Mobile 2',
  'Landline / Tel','Contact Email','Company Email','Address','Website',
  'Status','Photo Link','AI Raw','Error'];

/* ---------- SECTION A: behavior (baseline AND v2 must pass) ---------- */

t('A1 headers pinned exactly', () => {
  const c = loadGas(makeEnv());
  eq(JSON.stringify(c.HEADERS), JSON.stringify(H), 'HEADERS');
  eq(JSON.stringify(c.CHECKLIST_HEADERS), JSON.stringify(CLH), 'CHECKLIST_HEADERS');
  eq(JSON.stringify(c.CARD_HEADERS), JSON.stringify(CDH), 'CARD_HEADERS');
});

t('A2 fmtTotal_ Indian formats (hand-computed)', () => {
  const c = loadGas(makeEnv());
  eq(c.fmtTotal_('₹ 12,345.6'), '12,345.60');   // 12345.6 -> 12,345.60
  eq(c.fmtTotal_('149000'), '1,49,000.00');           // Indian grouping by hand
  eq(c.fmtTotal_(''), '');
  eq(c.fmtTotal_('N/A'), 'N/A');                      // non-number returned as-is
});

t('A3 parseInvoices_ array / single / garbage', () => {
  const c = loadGas(makeEnv());
  eq(c.parseInvoices_('[{"a":1},{"a":2}]').length, 2);
  eq(c.parseInvoices_('note {"a":1} end').length, 1);
  eq(c.parseInvoices_('sorry, no data here'), null);
});

t('A4 wrong PIN -> ok:false, nothing written anywhere', () => {
  const env = makeEnv(); const c = loadGas(env);
  const r = c.processInvoice(Object.assign({}, PAY, { pin: '9999' }));
  eq(r.ok, false); ok(/PIN/.test(r.error), 'mentions PIN');
  eq(env.calls.appendRow + env.calls.setValue + env.calls.setValues, 0, 'no writes');
});

t('A5 one bill -> one data row, exact cells, return shape', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true); eq(r.count, 1); eq(r.status, 'Read - review');
  ok(/^X-260714-101500-\d{2}$/.test(r.id), 'id format, got ' + r.id);
  eq(JSON.stringify(Object.keys(r).sort()),
     JSON.stringify(['count','fields','id','ok','status']), 'return keys');
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + 1 data row');
  eq(tab.rows[0].length, 18); eq(tab.rows[1].length, 18);
  eq(cell(tab, 1, 'Status', H), 'Read - review');
  eq(cell(tab, 1, 'Vendor Name', H), 'Tata Steel');
  eq(cell(tab, 1, 'Total Invoice Amount', H), '1,180.00');  // 1180 -> by hand
  eq(cell(tab, 1, 'Uploaded By', H), 'Ramesh');
  eq(cell(tab, 1, 'Photo Link', H), 'drive://b.jpg');
  eq(cell(tab, 1, 'Vendor PAN', H), '');                    // pan empty stays empty
});

t('A6 two bills in one PDF -> 2 rows, -01/-02, shared link', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL, Object.assign({}, BILL, { invoice_no: 'INV-10', total: '250' })]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true); eq(r.count, 2);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 3);
  ok(/-01$/.test(cell(tab, 1, 'Upload ID', H)), 'row1 -01');
  ok(/-02$/.test(cell(tab, 2, 'Upload ID', H)), 'row2 -02');
  eq(cell(tab, 1, 'Photo Link', H), cell(tab, 2, 'Photo Link', H), 'shared link');
  eq(cell(tab, 2, 'Total Invoice Amount', H), '250.00');
});

t('A7 garbage AI -> single ERROR row, ok:false', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push({ getResponseCode: () => 200, getContentText: () =>
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'sorry, unreadable' }] } }] }) });
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + 1 ERROR row');
  eq(cell(tab, 1, 'Status', H), 'ERROR');
  ok(String(cell(tab, 1, 'Error', H)).length > 0, 'error text present');
  eq(cell(tab, 1, 'Photo Link', H), 'drive://b.jpg', 'photo still saved');
});

t('A8 retry ladder: one 503 then 200 still succeeds', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini503(), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.length, 2);
});

t('A9 checklist -> rows CL-...-01/-02, done counts, return shape', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([
    { task: 'Bank rec', owner: 'Asha', department: 'Accounts', deadline: 'EOD', status: 'Done' },
    { task: 'Petty cash', owner: 'Ravi', department: 'Accounts', deadline: 'EOD', status: 'Not Done' }
  ]));
  const r = c.processChecklist({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' });
  eq(r.ok, true); eq(r.total, 2); eq(r.done, 1); eq(r.notDone, 1);
  eq(JSON.stringify(Object.keys(r).sort()),
     JSON.stringify(['done','id','notDone','ok','total']));
  const tab = env.docs[c.CHECKLIST_SHEET_ID]._tabs['Checklist Log'];
  eq(tab.rows.length, 3);
  ok(/^CL-260714-101500-01$/.test(cell(tab, 1, 'Log ID', CLH)), 'log id, got ' + cell(tab, 1, 'Log ID', CLH));
  eq(cell(tab, 1, 'Status', CLH), 'Done');
  eq(cell(tab, 2, 'Status', CLH), 'Not Done');
});

t('A10 card -> Vendor Directory row, New - review, return shape', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([{ company_name: 'Johnson Lifts', contact_person: 'Priya',
    brand_name: '', category: 'Lifts', company_type: '', designation: '', mobile_1: '',
    mobile_2: '', landline: '', contact_email: '', company_email: '', address: '', website: '' }]));
  const r = c.processCard({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' });
  eq(r.ok, true); eq(r.count, 1);
  eq(r.first.company, 'Johnson Lifts'); eq(r.first.person, 'Priya');
  const tab = env.docs[c.CARD_SHEET_ID]._tabs['Vendor Directory'];
  eq(cell(tab, 1, 'Status', CDH), 'New - review');
  ok(/^V-260714-101500$/.test(cell(tab, 1, 'Vendor ID', CDH)), 'single card unsuffixed');
});

/* ---------- SECTION B (--v2 only): v2 mechanics, added in Task 2 ---------- */
if (V2) require('./run_l2_v2')({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL });

console.log('----------------------------------------');
console.log('PASS ' + pass + '  FAIL ' + fail + (V2 ? '  (A+B)' : '  (A only)'));
process.exitCode = fail ? 1 : 0;
```

- [ ] **Step 3: Run section A against the CURRENT Code.gs**

Run: `node test/run_l2.js`
Expected: all A-tests PASS (this is the baseline). If any A-test fails, the test's
expectation is wrong — fix the test to match observed current behavior (the current
app is the ground truth), never "fix" the old code.
Note: A5/A6/A7 exercise the old code's `appendRow`+`setValue` path; the mock supports both paths, assertions are on final sheet state only.

- [ ] **Step 4: Commit**

```powershell
git add test/gas_mocks.js test/run_l2.js
git commit -m "test: L2 harness + baseline oracle checks (green on v1 backend)"
```

---

### Task 2: Rewrite Code.gs as one shared engine

**Files:**
- Modify: `Code.gs` (full rewrite, carrying pinned blocks verbatim)
- Create: `test/run_l2_v2.js` (section B)
- Test: `node test/run_l2.js` and `node test/run_l2.js --v2`

**Interfaces:**
- Consumes: harness from Task 1.
- Produces: same public GAS API (Global Constraints); internals used by tests:
  `MODES` (keys `bill|checklist|card`), `processUpload_(modeKey,payload)`,
  `callGemini_(b64,mime,prompt,schema)`, `arraySchema_(fieldKeys)`,
  `appendRows_(M,rows)`, `getFolder_(propKey,name)`, `colOf_(headers,name)`.

- [ ] **Step 1: Write `test/run_l2_v2.js` (section B — v2 mechanics)**

```js
'use strict';
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

t('B1 enforced-JSON: responseMimeType + ARRAY schema with mode fields', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  const gc = env.calls.fetch[0].payload.generationConfig;
  eq(gc.responseMimeType, 'application/json');
  eq(gc.responseSchema.type, 'ARRAY');
  ok(gc.responseSchema.items.properties.vendor_name, 'schema has vendor_name');
  ok(gc.responseSchema.items.properties.total, 'schema has total');
});

t('B2 one setValues call writes all data rows; appendRow only for headers', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL, BILL]));
  c.processInvoice(PAY);
  eq(env.calls.setValues, 1, 'exactly one batched write');
  eq(env.calls.setValue, 0, 'no per-cell writes');
  eq(env.calls.appendRow, 1, 'appendRow only for the header row');
});

t('B3 lock acquired and released on success and on AI failure', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  eq(env.lock.acquired, 1); eq(env.lock.released, 1);
  env.fetchQueue.push({ getResponseCode: () => 200, getContentText: () =>
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'junk' }] } }] }) });
  c.processInvoice(PAY);
  eq(env.lock.acquired, 2); eq(env.lock.released, 2);
});

t('B4 lock busy -> ok:false friendly error, no rows written', () => {
  const env = makeEnv(); env.lock.nextTryLock = false;
  const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, false); ok(/busy|moment/i.test(r.error), 'friendly busy message');
  eq(env.calls.setValues, 0);
});

t('B5 engine is shared: all three public fns route through processUpload_', () => {
  const c = loadGas(makeEnv());
  ok(typeof c.processUpload_ === 'function');
  ok(typeof c.MODES === 'object');
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill','card','checklist']));
  ok(!('callGeminiWithPrompt_' in c), 'duplicate Gemini caller removed');
});
};
```

- [ ] **Step 2: Run to verify section B fails on the old backend**

Run: `node test/run_l2.js --v2`
Expected: section A PASS, B1–B5 FAIL (old code: no schema, many setValue calls, no lock, no MODES).

- [ ] **Step 3: Rewrite `Code.gs`**

Keep the header comment block, then, in order:

1. **Config block** — verbatim L17–40 of `Code.gs@495abaa` (keeps owner's sheet IDs, placeholder key, PIN, model).
2. **Constants** — verbatim: `SHEET_TAB` L42, `HEADERS` L45–50, `PROMPT` L52–80, `FIELD_MAP` L82–94, `CHECKLIST_TAB`/`CHECKLIST_HEADERS`/`CHECKLIST_PROMPT`/`CHECKLIST_FIELD_MAP` L327–361, `CARD_TAB`/`CARD_HEADERS`/`CARD_PROMPT`/`CARD_FIELD_MAP` L525–579.
3. **Helpers** — verbatim: `parseJson_`/`parseInvoices_` L246–270, `pad2_` L272–274, `fmtTotal_` L276–283, `resolveSheetId_` L481–487. Plus new:

```js
function colOf_(headers, name) { return headers.indexOf(name); }

function arraySchema_(fieldKeys) {
  var props = {};
  for (var i = 0; i < fieldKeys.length; i++) props[fieldKeys[i]] = { type: "STRING" };
  return { type: "ARRAY", items: { type: "OBJECT", properties: props } };
}

function getFolder_(propKey, name) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(propKey);
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder(name);
  props.setProperty(propKey, f.getId());
  return f;
}
```

4. **`doGet`** — verbatim L97–103.
5. **MODES table + engine + wrappers + shared writer + Gemini caller:**

```js
// ================  THE SHARED ENGINE (one path for all 3 modes)  ================
// Each mode says: which sheet/tab/columns, what to ask Gemini, how one AI
// object becomes one row, and what to tell the phone. processUpload_ does
// the rest, identically for every mode.

var MODES = {

  bill: {
    idPrefix: "X-", idRand: true,
    sheetId: function () { return SHEET_ID; },
    tab: SHEET_TAB, headers: HEADERS,
    prompt: PROMPT, fieldKeys: Object.keys(FIELD_MAP),
    folderProp: "PHOTO_FOLDER_ID", folderName: "Xtract Invoice Photos",
    readFailMsg: "Could not read the bill - try a clearer file.",
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(HEADERS);
      row[colOf_(HEADERS, "Upload ID")]   = (total > 1) ? (ctx.id + "-" + pad2_(n + 1)) : ctx.id;
      row[colOf_(HEADERS, "Uploaded At")] = ctx.when;
      row[colOf_(HEADERS, "Uploaded By")] = ctx.by;
      row[colOf_(HEADERS, "Site")]        = ctx.site;
      row[colOf_(HEADERS, "Status")]      = "Read - review";
      row[colOf_(HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(HEADERS, "AI Raw")]      = JSON.stringify(data).slice(0, 5000);
      var fields = {};
      for (var key in FIELD_MAP) {
        var header = FIELD_MAP[key];
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        if (header === "Total Invoice Amount") val = fmtTotal_(val);
        row[colOf_(HEADERS, header)] = val;
        fields[header] = val;
      }
      out.push(fields);
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(HEADERS);
      row[colOf_(HEADERS, "Upload ID")]   = ctx.id;
      row[colOf_(HEADERS, "Uploaded At")] = ctx.when;
      row[colOf_(HEADERS, "Uploaded By")] = ctx.by;
      row[colOf_(HEADERS, "Site")]        = ctx.site;
      row[colOf_(HEADERS, "Status")]      = "ERROR";
      row[colOf_(HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(HEADERS, "AI Raw")]      = String(raw).slice(0, 5000);
      row[colOf_(HEADERS, "Error")]       = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx) {
      return { ok: true, id: ctx.id, status: "Read - review",
               count: list.length, fields: out[0] };
    }
  },

  checklist: {
    idPrefix: "CL-", idRand: false,
    sheetId: function () { return CHECKLIST_SHEET_ID; },
    tab: CHECKLIST_TAB, headers: CHECKLIST_HEADERS,
    prompt: CHECKLIST_PROMPT, fieldKeys: Object.keys(CHECKLIST_FIELD_MAP),
    folderProp: "CHECKLIST_FOLDER_ID", folderName: "Xtract Checklist Photos",
    readFailMsg: "Could not read the checklist - try a clearer photo.",
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(CHECKLIST_HEADERS);
      row[colOf_(CHECKLIST_HEADERS, "Log ID")]              = ctx.id + "-" + pad2_(n + 1);
      row[colOf_(CHECKLIST_HEADERS, "Date")]                = ctx.dateStr;
      row[colOf_(CHECKLIST_HEADERS, "Submitted At")]        = ctx.when;
      row[colOf_(CHECKLIST_HEADERS, "Process Coordinator")] = ctx.by;
      row[colOf_(CHECKLIST_HEADERS, "Photo Link")]          = ctx.photoLink;
      row[colOf_(CHECKLIST_HEADERS, "AI Raw")]              = JSON.stringify(data).slice(0, 500);
      for (var key in CHECKLIST_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[colOf_(CHECKLIST_HEADERS, CHECKLIST_FIELD_MAP[key])] = val;
      }
      out.push({ status: String(data.status || "").trim() });
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(CHECKLIST_HEADERS);
      row[colOf_(CHECKLIST_HEADERS, "Log ID")]              = ctx.id;
      row[colOf_(CHECKLIST_HEADERS, "Date")]                = ctx.dateStr;
      row[colOf_(CHECKLIST_HEADERS, "Submitted At")]        = ctx.when;
      row[colOf_(CHECKLIST_HEADERS, "Process Coordinator")] = ctx.by;
      row[colOf_(CHECKLIST_HEADERS, "Status")]              = "ERROR";
      row[colOf_(CHECKLIST_HEADERS, "Photo Link")]          = ctx.photoLink;
      row[colOf_(CHECKLIST_HEADERS, "AI Raw")]              = String(raw).slice(0, 5000);
      row[colOf_(CHECKLIST_HEADERS, "Error")]               = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx) {
      var done = 0, notDone = 0;
      for (var i = 0; i < out.length; i++) {
        if (out[i].status === "Done") done++;
        if (out[i].status === "Not Done") notDone++;
      }
      return { ok: true, id: ctx.id, total: list.length, done: done, notDone: notDone };
    }
  },

  card: {
    idPrefix: "V-", idRand: false,
    sheetId: function () { return CARD_SHEET_ID; },
    tab: CARD_TAB, headers: CARD_HEADERS,
    prompt: CARD_PROMPT, fieldKeys: Object.keys(CARD_FIELD_MAP),
    folderProp: "CARD_FOLDER_ID", folderName: "Xtract Business Cards",
    readFailMsg: "Could not read the card - try a clearer photo.",
    row: function (data, n, total, ctx, out) {
      var row = blankRowFor_(CARD_HEADERS);
      row[colOf_(CARD_HEADERS, "Vendor ID")]   = (total > 1) ? (ctx.id + "-" + pad2_(n + 1)) : ctx.id;
      row[colOf_(CARD_HEADERS, "Captured At")] = ctx.when;
      row[colOf_(CARD_HEADERS, "Captured By")] = ctx.by;
      row[colOf_(CARD_HEADERS, "Status")]      = "New - review";
      row[colOf_(CARD_HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(CARD_HEADERS, "AI Raw")]      = JSON.stringify(data).slice(0, 500);
      for (var key in CARD_FIELD_MAP) {
        var val = (data[key] == null) ? "" : String(data[key]).trim();
        row[colOf_(CARD_HEADERS, CARD_FIELD_MAP[key])] = val;
      }
      out.push({ company: String(data.company_name || "").trim(),
                 person:  String(data.contact_person || "").trim() });
      return row;
    },
    errorRow: function (ctx, raw) {
      var row = blankRowFor_(CARD_HEADERS);
      row[colOf_(CARD_HEADERS, "Vendor ID")]   = ctx.id;
      row[colOf_(CARD_HEADERS, "Captured At")] = ctx.when;
      row[colOf_(CARD_HEADERS, "Captured By")] = ctx.by;
      row[colOf_(CARD_HEADERS, "Status")]      = "ERROR";
      row[colOf_(CARD_HEADERS, "Photo Link")]  = ctx.photoLink;
      row[colOf_(CARD_HEADERS, "AI Raw")]      = String(raw).slice(0, 5000);
      row[colOf_(CARD_HEADERS, "Error")]       = "AI did not return readable data.";
      return row;
    },
    result: function (list, out, ctx) {
      return { ok: true, id: ctx.id, count: list.length,
               first: { company: out[0].company, person: out[0].person } };
    }
  }
};

// The three names the phone calls — unchanged forever.
function processInvoice(payload)  { return processUpload_("bill", payload); }
function processChecklist(payload){ return processUpload_("checklist", payload); }
function processCard(payload)     { return processUpload_("card", payload); }

function processUpload_(modeKey, payload) {
  var M = MODES[modeKey];
  try {
    if (!payload || payload.pin !== CREW_PIN) {
      return { ok: false, error: "Wrong PIN - ask the office for the correct one." };
    }
    if (!payload.b64) {
      return { ok: false, error: "No photo received - please try again." };
    }
    var now = new Date();
    var ctx = {
      by:   String(payload.name || "").trim() || "(unknown)",
      site: String(payload.site || "").trim() || "(unspecified)",
      when:    Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy HH:mm"),
      dateStr: Utilities.formatDate(now, "GMT+5:30", "dd/MM/yyyy"),
      id: M.idPrefix + Utilities.formatDate(now, "GMT+5:30", "yyMMdd-HHmmss")
          + (M.idRand ? "-" + Math.floor(Math.random() * 90 + 10) : "")
    };
    var mime = payload.mime || "image/jpeg";

    // 1) Photo to Drive FIRST — even if everything after this fails,
    //    the original is never lost.
    var fname = payload.filename || (ctx.id + ".jpg");
    var blob  = Utilities.newBlob(Utilities.base64Decode(payload.b64), mime, fname);
    ctx.photoLink = getFolder_(M.folderProp, M.folderName).createFile(blob).getUrl();

    // 2) Gemini reads it (enforced-JSON: reply is always a machine-readable array).
    var raw  = callGemini_(payload.b64, mime, M.prompt, arraySchema_(M.fieldKeys));
    var list = parseInvoices_(raw);
    if (!list || !list.length) {
      appendRows_(M, [M.errorRow(ctx, raw)]);
      return { ok: false, error: M.readFailMsg };
    }

    // 3) Build every row, then write them all in ONE call.
    var rows = [], out = [];
    for (var n = 0; n < list.length; n++) rows.push(M.row(list[n], n, list.length, ctx, out));
    appendRows_(M, rows);
    return M.result(list, out, ctx);

  } catch (err) {
    return { ok: false, error: String(err) };   // never crash silently
  }
}

// One batched write, guarded by a lock so two phones can't scramble rows.
function appendRows_(M, rows) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error("Sheet is busy - please try again in a moment.");
  }
  try {
    var ss = SpreadsheetApp.openById(resolveSheetId_(M.sheetId()));
    var sh = ss.getSheetByName(M.tab);
    if (!sh) sh = ss.insertSheet(M.tab);
    if (sh.getLastRow() === 0) { sh.appendRow(M.headers); sh.setFrozenRows(1); }
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, M.headers.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

function blankRowFor_(headers) {
  var r = [];
  for (var i = 0; i < headers.length; i++) r.push("");
  return r;
}

// ---------------------  the single Gemini caller  ---------------------
function callGemini_(b64, mime, prompt, schema) {
  var url = "https://generativelanguage.googleapis.com/v1beta/models/"
          + GEMINI_MODEL + ":generateContent?key=" + GEMINI_API_KEY;
  var body = {
    contents: [{ parts: [
      { text: prompt },
      { inline_data: { mime_type: mime, data: b64 } }
    ]}],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 0 },
      responseMimeType: "application/json",   // Gemini must reply pure JSON
      responseSchema: schema                  // ...matching this exact shape
    }
  };
  var waits = [3, 6, 12, 20];   // free tier gets busy; be patient
  for (var i = 0; i <= waits.length; i++) {
    var resp = UrlFetchApp.fetch(url, {
      method: "post", contentType: "application/json",
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
    var code = resp.getResponseCode();
    if (code === 200) {
      var out = JSON.parse(resp.getContentText());
      var cands = out.candidates || [];
      if (!cands.length) return "";
      var parts = (cands[0].content && cands[0].content.parts) || [];
      return parts.map(function (p) { return p.text || ""; }).join("");
    }
    if ((code === 503 || code === 429) && i < waits.length) {
      Utilities.sleep(waits[i] * 1000);
      continue;
    }
    throw new Error("Gemini HTTP " + code + ": " + resp.getContentText().slice(0, 300));
  }
  return "";
}
```

Old functions that must NOT reappear: `callGeminiWithPrompt_`, `getSheet_`, `getChecklistSheet_`, `getCardSheet_`, `blankRow_`, `blankChecklistRow_`, `blankCardRow_`, `col_`, `clCol_`, `cardCol_`, `setCell_`, `getPhotoFolder_`, `getChecklistFolder_`, `getCardFolder_`.

- [ ] **Step 4: Run all tests**

Run: `node test/run_l2.js --v2`
Expected: A1–A10 and B1–B5 all PASS. A-tests are the byte-compat regression net; if any A-test fails, fix Code.gs (not the test).

- [ ] **Step 5: Commit**

```powershell
git add Code.gs test/run_l2_v2.js
git commit -m "feat: one shared engine - batched row writes, lock, enforced-JSON Gemini"
```

---

### Task 3: New Index.html — dark-mint queue UI

**Files:**
- Modify: `Index.html` (full rewrite)

**Interfaces:**
- Consumes: `google.script.run.withSuccessHandler(cb).withFailureHandler(fb).processInvoice|processChecklist|processCard(payload)`.
- Produces (relied on by Task 4's browser tests): element ids `setup`, `home`, `sending`, `pin`, `name`, `site`, `file`, `filePdf`, `queueList`, `sendBtn`, `tickList`, `statRow`, `retryBtn`, `moreBtn`, `crash`, `crashDetails`; globals `queue` (array of `{b64,mime,name,kind,status,msg}`), `addFiles(fileList)`, `send()`, `retryFailed()`; queue item statuses `ready|sending|done|fail`.

- [ ] **Step 1: Replace `Index.html` with the complete file below**

Design rules (from the approved Figma): tokens per Global Constraints; screens = Setup / Home(queue) / Sending(ticks+stats). All dynamic text via `textContent` (no innerHTML with data). Crash-catcher mandatory. Images downscaled to 1600px JPEG q0.72 (unchanged behavior); PDFs sent as-is. Camera input single-shot appends; gallery/PDF picker has `multiple`. Sends are strictly sequential. Failed items keep their `b64` for retry. Mode switch with a non-empty queue asks `confirm()` before clearing.

```html
<!DOCTYPE html>
<html>
<head>
<base target="_top">
<meta charset="utf-8">
<style>
  :root{
    --bg:#1B241F; --surf:#263129; --surf2:#33423A;
    --mint:#4CDE8D; --ink:#0E2418; --coral:#F97066; --corals:#3C2B29;
    --amber:#F5C04E; --ambers:#3D3527; --mints:#22362B;
    --txt:#F2F6F3; --sub:#9FB3A8;
  }
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  body{margin:0;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;
       background:var(--bg);color:var(--txt)}
  .wrap{max-width:520px;margin:0 auto;padding:20px 16px 40px}
  h1{font-size:22px;margin:6px 0 2px}
  .sub{color:var(--sub);font-size:14px;margin:0 0 16px}
  .mark{width:48px;height:48px;border-radius:14px;background:var(--mint);
        display:flex;align-items:center;justify-content:center;font-size:20px;margin-bottom:10px}
  .card{background:var(--surf);border-radius:16px;padding:16px;margin-bottom:12px}
  label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px;color:var(--sub)}
  input[type=text],input[type=tel]{width:100%;padding:14px;font-size:16px;color:var(--txt);
        background:var(--surf);border:1px solid var(--surf2);border-radius:14px}
  input::placeholder{color:var(--sub)}
  .btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;
       border:0;border-radius:16px;min-height:52px;padding:14px;font-size:17px;
       font-weight:700;color:var(--ink);background:var(--mint);margin-top:12px;cursor:pointer}
  .btn.ghost{background:var(--surf);color:var(--mint)}
  .btn.coral{background:var(--coral)}
  .btn:active{opacity:.85}
  .btn:disabled{opacity:.45}
  .who{font-size:13px;color:var(--sub);margin-bottom:12px}
  .who a{color:var(--mint);text-decoration:none;font-weight:600}
  .modes{display:flex;gap:8px;margin-bottom:14px}
  .mode{flex:1;border:0;border-radius:12px;padding:12px 6px;font-size:13px;
        font-weight:700;background:var(--surf);color:var(--sub);cursor:pointer;min-height:48px}
  .mode.active{background:var(--mint);color:var(--ink)}
  .qhead{display:flex;justify-content:space-between;align-items:center;margin:4px 2px 8px}
  .qhead b{font-size:16px}
  .qhead a{color:var(--coral);font-size:13px;font-weight:600;text-decoration:none}
  .item{display:flex;align-items:center;gap:12px;background:var(--surf);
        border-radius:16px;padding:12px;margin-bottom:8px}
  .item.fail{background:var(--corals)}
  .thumb{width:48px;height:48px;border-radius:12px;background:var(--surf2);
         display:flex;align-items:center;justify-content:center;font-size:20px;
         flex:none;overflow:hidden}
  .thumb img{width:100%;height:100%;object-fit:cover}
  .meta{flex:1;min-width:0}
  .meta .nm{font-size:15px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .meta .st{font-size:13px;color:var(--sub);margin-top:2px}
  .item.fail .st{color:var(--coral)}
  .item .st.done{color:var(--mint)}
  .item .st.work{color:var(--amber)}
  .x{flex:none;border:0;background:var(--surf2);color:var(--sub);border-radius:999px;
     width:34px;height:34px;font-size:14px;font-weight:700;cursor:pointer}
  .tick{width:30px;height:30px;border-radius:999px;display:flex;align-items:center;
        justify-content:center;font-size:14px;font-weight:800;color:var(--ink);flex:none}
  .tick.ready{background:var(--surf2);color:var(--sub)}
  .tick.sending{background:var(--amber)}
  .tick.done{background:var(--mint)}
  .tick.fail{background:var(--coral)}
  .retryOne{flex:none;border:0;background:var(--coral);color:var(--ink);border-radius:999px;
            padding:8px 14px;font-size:13px;font-weight:700;cursor:pointer}
  .stats{display:flex;gap:10px;margin:12px 0}
  .stat{flex:1;border-radius:16px;padding:14px;text-align:center}
  .stat .n{font-size:28px;font-weight:800}
  .stat .l{font-size:13px;font-weight:500;margin-top:2px}
  .row2{display:flex;gap:10px}
  .row2 .btn{margin-top:12px}
  .hidden{display:none}
  .spin{display:inline-block;width:14px;height:14px;border:2px solid var(--ink);
        border-top-color:transparent;border-radius:50%;animation:s 1s linear infinite;vertical-align:-2px}
  @keyframes s{to{transform:rotate(360deg)}}
  .note{font-size:12px;color:var(--sub);margin-top:18px;text-align:center}
  #crash{position:fixed;left:12px;right:12px;bottom:12px;background:var(--corals);
         border:1px solid var(--coral);border-radius:16px;padding:14px;z-index:99}
  #crash h3{margin:0 0 6px;color:var(--coral);font-size:15px}
  #crash p{margin:0 0 8px;font-size:13px;color:var(--txt)}
  #crashDetails{width:100%;height:52px;font-size:11px;background:var(--bg);
         color:var(--sub);border:0;border-radius:8px;padding:6px}
  #crash .btn{min-height:40px;padding:8px;font-size:14px}
</style>
</head>
<body>
<div class="wrap">

  <!-- ===== First-time setup ===== -->
  <div id="setup" class="hidden">
    <div class="mark">⚡</div>
    <h1>Welcome!</h1>
    <p class="sub">Sign in once — this phone remembers you.</p>
    <div class="card">
      <label>Crew PIN</label>
      <input id="pin" type="tel" placeholder="Ask the office" inputmode="numeric">
      <label>Your name</label>
      <input id="name" type="text" placeholder="e.g. Ramesh">
      <label>Site</label>
      <input id="site" type="text" placeholder="e.g. Andheri site">
    </div>
    <button class="btn" onclick="saveSetup()">Save &amp; continue&nbsp;&nbsp;→</button>
  </div>

  <!-- ===== Home: queue ===== -->
  <div id="home" class="hidden">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h1 style="margin:0">Xtract Upload</h1>
      <span class="who" style="margin:0" id="who"></span>
    </div>
    <div class="modes">
      <button class="mode active" id="modeBill" onclick="setMode('bill')">📄 Bill</button>
      <button class="mode" id="modeChecklist" onclick="setMode('checklist')">☑️ Checklist</button>
      <button class="mode" id="modeCard" onclick="setMode('card')">👤 Card</button>
    </div>
    <div class="qhead">
      <b id="qCount">No photos yet</b>
      <a href="#" id="qClear" class="hidden" onclick="clearQueue();return false">clear all</a>
    </div>
    <div id="queueList"></div>
    <input id="file" type="file" accept="image/*" capture="environment" class="hidden" onchange="addFiles(this.files);this.value=''">
    <input id="filePdf" type="file" accept="application/pdf,image/*" multiple class="hidden" onchange="addFiles(this.files);this.value=''">
    <div class="row2">
      <button class="btn ghost" onclick="document.getElementById('file').click()">📷 Camera</button>
      <button class="btn ghost" id="uploadBtn" onclick="document.getElementById('filePdf').click()">🖼️ Upload</button>
    </div>
    <button class="btn hidden" id="sendBtn" onclick="send()"></button>
    <p class="note">VK Shah Group · bills go straight to the office sheet</p>
  </div>

  <!-- ===== Sending / result ===== -->
  <div id="sending" class="hidden">
    <h1 id="sendTitle">Sending to office…</h1>
    <p class="sub" id="sendSub">Keep the app open until every tick is green.</p>
    <div id="tickList"></div>
    <div class="stats" id="statRow"></div>
    <button class="btn coral hidden" id="retryBtn" onclick="retryFailed()"></button>
    <button class="btn ghost hidden" id="moreBtn" onclick="backHome()">➕&nbsp; Add more</button>
    <p class="note">VK Shah Group · bills go straight to the office sheet</p>
  </div>

  <!-- ===== Crash catcher (App Forge mandatory) ===== -->
  <div id="crash" class="hidden">
    <h3>Something broke in the app itself</h3>
    <p>Not your fault. Tap copy and send the details to the office.</p>
    <textarea id="crashDetails" readonly></textarea>
    <div class="row2">
      <button class="btn ghost" onclick="copyCrash()">📋 Copy details</button>
      <button class="btn" onclick="location.reload()">↻ Restart app</button>
    </div>
  </div>
</div>

<script>
  // ---------- crash catcher: any JS error -> friendly box ----------
  function showCrash(msg) {
    var box = document.getElementById("crash");
    document.getElementById("crashDetails").value =
      "Xtract Upload error\n" + new Date().toString() + "\n" + msg;
    box.classList.remove("hidden");
  }
  window.onerror = function (m, src, line, col) {
    showCrash(m + " @ " + (src || "?") + ":" + line + ":" + col); return false;
  };
  window.addEventListener("unhandledrejection", function (e) {
    showCrash("Promise: " + (e.reason && e.reason.message || e.reason));
  });
  function copyCrash() {
    var ta = document.getElementById("crashDetails");
    ta.select(); ta.setSelectionRange(0, 99999);
    try { navigator.clipboard.writeText(ta.value); } catch (e) { document.execCommand("copy"); }
  }

  // ---------- state ----------
  var queue = [];                 // {b64, mime, name, kind:'img'|'pdf', status:'ready'|'sending'|'done'|'fail', msg, thumb}
  var currentMode = "bill";
  var busy = false;               // true while the queue is being sent
  var MODE_TXT = {
    bill:      { noun: "bill",      method: "processInvoice"  },
    checklist: { noun: "checklist", method: "processChecklist" },
    card:      { noun: "card",      method: "processCard"     }
  };

  // ---------- identity ----------
  function ident() {
    return { pin: localStorage.getItem("xt_pin") || "",
             name: localStorage.getItem("xt_name") || "",
             site: localStorage.getItem("xt_site") || "" };
  }
  function show(id) {
    ["setup", "home", "sending"].forEach(function (s) {
      document.getElementById(s).classList.toggle("hidden", s !== id);
    });
  }
  function start() {
    var id = ident();
    if (!id.pin || !id.name || !id.site) { show("setup"); return; }
    var who = document.getElementById("who");
    who.textContent = id.name + " · " + id.site + " ";
    var a = document.createElement("a");
    a.textContent = "change"; a.href = "#";
    a.onclick = function () { editMe(); return false; };
    who.appendChild(a);
    show("home"); renderQueue();
  }
  function saveSetup() {
    var pin  = document.getElementById("pin").value.trim();
    var name = document.getElementById("name").value.trim();
    var site = document.getElementById("site").value.trim();
    if (!pin || !name || !site) { alert("Please fill PIN, name and site."); return; }
    localStorage.setItem("xt_pin", pin);
    localStorage.setItem("xt_name", name);
    localStorage.setItem("xt_site", site);
    start();
  }
  function editMe() {
    var id = ident();
    document.getElementById("pin").value = id.pin;
    document.getElementById("name").value = id.name;
    document.getElementById("site").value = id.site;
    show("setup");
  }

  // ---------- modes ----------
  function setMode(m) {
    if (m === currentMode) return;
    if (queue.length && !confirm("Switch mode? The current photo list will be cleared.")) return;
    currentMode = m; queue = [];
    ["Bill", "Checklist", "Card"].forEach(function (n) {
      document.getElementById("mode" + n).classList.toggle("active", n.toLowerCase() === m);
    });
    document.getElementById("uploadBtn").style.display = (m === "checklist") ? "none" : "flex";
    renderQueue();
  }

  // ---------- queue building ----------
  function addFiles(files) {
    for (var i = 0; i < files.length; i++) addOne(files[i]);
  }
  function addOne(f) {
    if (f.type === "application/pdf") {
      var r = new FileReader();
      r.onload = function () {
        queue.push({ b64: r.result.split(",")[1], mime: "application/pdf",
                     name: f.name || ("file_" + Date.now() + ".pdf"),
                     kind: "pdf", status: "ready", msg: "PDF · ready", thumb: null });
        renderQueue();
      };
      r.onerror = function () { alert("Could not read that PDF — try again."); };
      r.readAsDataURL(f);
      return;
    }
    var img = new Image(), url = URL.createObjectURL(f);
    img.onload = function () {
      var maxEdge = 1600, s = Math.min(1, maxEdge / Math.max(img.width, img.height));
      var c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      var dataUrl = c.toDataURL("image/jpeg", 0.72);
      URL.revokeObjectURL(url);
      queue.push({ b64: dataUrl.split(",")[1], mime: "image/jpeg",
                   name: "photo_" + (queue.length + 1) + "_" + Date.now() + ".jpg",
                   kind: "img", status: "ready", msg: "Photo · ready", thumb: dataUrl });
      renderQueue();
    };
    img.onerror = function () { URL.revokeObjectURL(url); alert("Could not read that image — try again."); };
    img.src = url;
  }
  function removeAt(i) { queue.splice(i, 1); renderQueue(); }
  function clearQueue() {
    if (queue.length && confirm("Remove all photos from the list?")) { queue = []; renderQueue(); }
  }

  // ---------- rendering (textContent only — never HTML from data) ----------
  function renderQueue() {
    var list = document.getElementById("queueList");
    list.textContent = "";
    queue.forEach(function (q, i) {
      var it = document.createElement("div"); it.className = "item";
      var th = document.createElement("div"); th.className = "thumb";
      if (q.thumb) { var im = document.createElement("img"); im.src = q.thumb; th.appendChild(im); }
      else th.textContent = "📑";
      var meta = document.createElement("div"); meta.className = "meta";
      var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = q.name;
      var st = document.createElement("div"); st.className = "st"; st.textContent = q.msg;
      meta.appendChild(nm); meta.appendChild(st);
      var x = document.createElement("button"); x.className = "x"; x.textContent = "✕";
      x.onclick = function () { removeAt(i); };
      it.appendChild(th); it.appendChild(meta); it.appendChild(x);
      list.appendChild(it);
    });
    var noun = MODE_TXT[currentMode].noun;
    document.getElementById("qCount").textContent =
      queue.length ? (queue.length + " " + noun + (queue.length > 1 ? "s" : "") + " ready") : "No photos yet";
    document.getElementById("qClear").classList.toggle("hidden", !queue.length);
    var sb = document.getElementById("sendBtn");
    sb.classList.toggle("hidden", !queue.length);
    sb.textContent = "Send " + queue.length + " " + noun + (queue.length > 1 ? "s" : "") + "  →";
  }

  function renderTicks() {
    var list = document.getElementById("tickList");
    list.textContent = "";
    queue.forEach(function (q) {
      var it = document.createElement("div");
      it.className = "item" + (q.status === "fail" ? " fail" : "");
      var tk = document.createElement("div"); tk.className = "tick " + q.status;
      if (q.status === "sending") { var sp = document.createElement("span"); sp.className = "spin"; tk.appendChild(sp); }
      else tk.textContent = q.status === "done" ? "✓" : q.status === "fail" ? "✕" : "…";
      var meta = document.createElement("div"); meta.className = "meta";
      var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = q.name;
      var st = document.createElement("div");
      st.className = "st " + (q.status === "done" ? "done" : q.status === "sending" ? "work" : "");
      st.textContent = q.msg;
      meta.appendChild(nm); meta.appendChild(st);
      it.appendChild(tk); it.appendChild(meta);
      if (q.status === "fail") {
        var rb = document.createElement("button"); rb.className = "retryOne"; rb.textContent = "Retry";
        rb.onclick = function () { resend([q]); };
        it.appendChild(rb);
      }
      list.appendChild(it);
    });
    var done = 0, failN = 0, workN = 0;
    queue.forEach(function (q) { if (q.status === "done") done++;
      else if (q.status === "fail") failN++; else workN++; });
    var stats = document.getElementById("statRow");
    stats.textContent = "";
    [["Sent", done, "var(--mints)", "var(--mint)"],
     ["Working", workN, "var(--ambers)", "var(--amber)"],
     ["Failed", failN, "var(--corals)", "var(--coral)"]].forEach(function (s) {
      var d = document.createElement("div"); d.className = "stat";
      d.style.background = s[2];
      var n = document.createElement("div"); n.className = "n"; n.textContent = s[1]; n.style.color = s[3];
      var l = document.createElement("div"); l.className = "l"; l.textContent = s[0]; l.style.color = s[3];
      d.appendChild(n); d.appendChild(l); stats.appendChild(d);
    });
    var rb = document.getElementById("retryBtn");
    rb.classList.toggle("hidden", busy || !failN);
    rb.textContent = "Retry failed (" + failN + ")";
    document.getElementById("moreBtn").classList.toggle("hidden", busy);
    var t = document.getElementById("sendTitle"), su = document.getElementById("sendSub");
    if (busy) { t.textContent = "Sending to office…"; su.textContent = "Keep the app open until every tick is green."; }
    else if (failN) { t.textContent = "Finished — " + failN + " problem" + (failN > 1 ? "s" : ""); su.textContent = "Failed items kept their photo. Tap Retry."; }
    else { t.textContent = "All done ✓"; su.textContent = done + " saved to the office sheet."; }
  }

  // ---------- sending (strictly one at a time) ----------
  function send() {
    if (!queue.length || busy) return;
    show("sending");
    resend(queue.filter(function (q) { return q.status !== "done"; }));
  }
  function retryFailed() {
    resend(queue.filter(function (q) { return q.status === "fail"; }));
  }
  function resend(items) {
    if (busy || !items.length) return;
    busy = true;
    items.forEach(function (q) { q.status = "ready"; q.msg = "Waiting…"; });
    renderTicks();
    var i = 0;
    function next() {
      if (i >= items.length) { busy = false; renderTicks(); return; }
      var q = items[i++]; var id = ident();
      q.status = "sending"; q.msg = "Uploading & reading…"; renderTicks();
      google.script.run
        .withSuccessHandler(function (res) { finishOne(q, res); next(); })
        .withFailureHandler(function (err) {
          q.status = "fail"; q.msg = "Connection failed — photo kept"; renderTicks(); next();
        })[MODE_TXT[currentMode].method](
          { pin: id.pin, name: id.name, site: id.site, b64: q.b64, mime: q.mime, filename: q.name });
    }
    next();
  }
  function finishOne(q, res) {
    if (!res || !res.ok) {
      q.status = "fail";
      q.msg = (res && res.error ? res.error : "Unknown error") + " — photo kept";
    } else {
      q.status = "done";
      if (currentMode === "bill") {
        var f = res.fields || {};
        q.msg = (res.count > 1 ? res.count + " bills · " : "") +
                (f["Vendor Name"] || "Saved") +
                (f["Total Invoice Amount"] ? " · ₹" + f["Total Invoice Amount"] : "");
      } else if (currentMode === "checklist") {
        q.msg = res.total + " tasks · " + res.done + " done · " + res.notDone + " not done";
      } else {
        q.msg = (res.first && res.first.company ? res.first.company : "Saved") +
                (res.count > 1 ? " +" + (res.count - 1) + " more" : "");
      }
    }
    renderTicks();
  }
  function backHome() {
    queue = queue.filter(function (q) { return q.status !== "done"; });
    queue.forEach(function (q) { if (q.status !== "ready") { q.status = "ready"; q.msg = "Ready to retry"; } });
    show("home"); renderQueue();
  }

  start();
</script>
</body>
</html>
```

- [ ] **Step 2: Quick parse check**

Run: `node -e "const s=require('fs').readFileSync('Index.html','utf8');const m=s.match(/<script>([\s\S]*)<\/script>/);new Function(m[1]);console.log('JS parses OK')"`
Expected: `JS parses OK`

- [ ] **Step 3: Commit**

```powershell
git add Index.html
git commit -m "feat: dark-mint queue UI - multi-photo, per-item retry, crash catcher"
```

---

### Task 4: L3 — real-browser verification of the queue UI

**Files:**
- Create: `test/make_preview.js`
- Create: `test/gas_mock_browser.js`
- Modify: `.gitignore` (add line `preview/`)

**Interfaces:**
- Consumes: Index.html element ids/globals from Task 3.
- Produces: `preview/index_preview.html` (generated, gitignored); browser globals `window.__sent` (array of `{method,payload}`), `window.__failPlan` (`{itemName: timesToFail}`), `window.__lastResult(mode)` fake-result builder.

- [ ] **Step 1: Write `test/gas_mock_browser.js`**

```js
// Browser-side mock of google.script.run for L3 testing. Injected into the
// preview page BEFORE the app's own script runs. Controlled via:
//   window.__failPlan = { "<filename>": <timesToFailFirst> }
//   window.__sent     = [ {method, payload}, ... ]  (recorded calls)
window.__sent = [];
window.__failPlan = {};
window.__fakeResult = function (method, payload) {
  if (method === "processInvoice") return { ok: true, id: "X-260714-101500-42",
    status: "Read - review", count: 1,
    fields: { "Vendor Name": "Tata Steel", "Total Invoice Amount": "1,180.00",
              "Date": "11/06/2026", "Invoice No.": "INV-9", "Billed To": "VK Shah" } };
  if (method === "processChecklist") return { ok: true, id: "CL-260714-101500",
    total: 12, done: 10, notDone: 2 };
  return { ok: true, id: "V-260714-101500", count: 1,
    first: { company: "Johnson Lifts", person: "Priya" } };
};
window.google = { script: { run: null } };
(function () {
  function makeRunner() {
    var okCb = null, failCb = null;
    var runner = {
      withSuccessHandler: function (cb) { okCb = cb; return runner; },
      withFailureHandler: function (cb) { failCb = cb; return runner; }
    };
    ["processInvoice", "processChecklist", "processCard"].forEach(function (m) {
      runner[m] = function (payload) {
        window.__sent.push({ method: m, payload: payload });
        setTimeout(function () {
          var n = payload.filename;
          if (window.__failPlan[n] > 0) {
            window.__failPlan[n]--;
            failCb(new Error("mock network failure"));
          } else {
            okCb(window.__fakeResult(m, payload));
          }
        }, 120);
      };
    });
    return runner;
  }
  Object.defineProperty(window.google.script, "run", { get: makeRunner });
})();
```

- [ ] **Step 2: Write `test/make_preview.js`**

```js
// Builds preview/index_preview.html = real Index.html + injected GAS mock.
// The app's own code is untouched — the mock only replaces google.script.run.
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'Index.html'), 'utf8');
const mock = fs.readFileSync(path.join(__dirname, 'gas_mock_browser.js'), 'utf8');
const out = html.replace('<script>', '<script>\n' + mock + '\n</script>\n<script>');
if (out === html) { console.error('inject point not found'); process.exit(1); }
fs.mkdirSync(path.join(root, 'preview'), { recursive: true });
fs.writeFileSync(path.join(root, 'preview', 'index_preview.html'), out);
console.log('preview/index_preview.html written');
```

- [ ] **Step 3: Build the preview and serve it**

Run: `node test/make_preview.js` then serve the repo folder on a fresh port (check
`.claude/launch.json` first for collisions — playbook rule): `python -m http.server 8097`
in the repo root, or the browser-pane preview server. Open
`http://localhost:8097/preview/index_preview.html`.

- [ ] **Step 4: Browser oracle checks (drive via javascript_tool; wrap in IIFE, no top-level const collisions)**

1. **Setup flow:** fill `#pin`=1234, `#name`=Ramesh, `#site`=Andheri via native setter + `input` events; click Save. Expect `#home` visible, `#who` starts with `Ramesh · Andheri`.
2. **Queue 3 photos:** build 3 File objects from canvas (playbook DataTransfer recipe), sizes ≈ 200×300 canvas each with distinct fill colors; `addFiles` via assigning `input#file.files` per file (or calling `addFiles(dt.files)`). Expect `#qCount` = `3 bills ready`, sendBtn text `Send 3 bills  →`, 3 `.item` nodes with `<img>` thumbs.
3. **Fail plan:** `window.__failPlan[queue[1].name] = 1`. Click `#sendBtn`. Wait ≤2s.
   Expect: `#tickList` has ticks `done, fail, done` in order; stats numbers Sent=2, Failed=1;
   `#retryBtn` visible with text `Retry failed (1)`; failed item's `.st` contains `photo kept`.
4. **Retry keeps the photo:** record `b64One = queue[1].b64`; click the item's `.retryOne`.
   Expect after ≤1s: all ticks done; stats Sent=3 Failed=0; title `All done ✓`;
   `window.__sent.length === 4` and `__sent[3].payload.b64 === b64One` (string equality — same photo, not re-picked).
5. **Sequential sends:** assert `__sent` timestamps strictly ordered (attach `t:Date.now()` in mock if needed) — no overlap since mock resolves before next fires.
6. **Crash catcher:** `setTimeout(function(){ throw new Error('L3 crash test') },0)`; expect `#crash` visible and `#crashDetails` value contains `L3 crash test`.
7. **Visual tokens:** `getComputedStyle(document.body).backgroundColor === 'rgb(27, 36, 31)'`; sendBtn background `rgb(76, 222, 141)`; screenshot for the delivery record (skip after one timeout per playbook — DOM reads above are the signal).
8. **Checklist mode result line:** switch mode (confirm dialog: override `window.confirm=()=>true` first), queue 1 photo, send; expect tick msg `12 tasks · 10 done · 2 not done`.

- [ ] **Step 5: Commit**

```powershell
git add test/make_preview.js test/gas_mock_browser.js .gitignore
git commit -m "test: L3 browser harness - preview build + google.script.run mock"
```

---

### Task 5: SETUP.txt refresh + delivery

**Files:**
- Modify: `SETUP.txt`

- [ ] **Step 1: Update SETUP.txt**

Keep steps 1–4 as-is (they still apply). Rewrite step 5 and the debugging section to describe: queue (snap several, one Send), per-item Retry keeps the photo, mode switch clears the list (asks first), new dark look, and the crash box ("copy details, send to office"). Add one line: "Updating from v1: paste both files fully, Deploy → Manage deployments → edit → New version. No new permissions will be asked."

- [ ] **Step 2: Full test suite one last time**

Run: `node test/run_l2.js --v2`
Expected: all PASS (A1–A10, B1–B5).

- [ ] **Step 3: Commit**

```powershell
git add SETUP.txt
git commit -m "docs: SETUP.txt for v2 - queue, retry, new look, update steps"
```

- [ ] **Step 4: Delivery message to owner** — what changed, the paste-and-deploy steps, the 2-minute live test (send 1 real bill / 1 checklist / 1 card; check 3 sheets + Drive folders + one deliberate airplane-mode failure → Retry), verification record with explicit levels: backend L2 (mocked Google services), phone UI L3 (real browser, mocked server), true end-to-end = owner's live test. Then App Forge SELF-SCORE + LEARN (playbook update).

## Self-review (done while writing)

- **Spec coverage:** byte-compat (A1/A5–A7 + carries), engine (B5), batching (B2), lock (B3/B4), JSON mode (B1), retry ladder (A8), queue/retry/crash (L3 #2–6), theme (L3 #7), SETUP (Task 5), no-scope-change (LockService/Properties scope-free), photos-first (engine order + A7 photo-link assert). Gaps: none found.
- **Placeholders:** none — every code step has complete code or an exact verbatim line-range pin.
- **Type consistency:** `processUpload_(modeKey,payload)`, `MODES.{bill,checklist,card}`, queue item `{b64,mime,name,kind,status,msg,thumb}`, element ids match between Tasks 3 and 4. Checked.
