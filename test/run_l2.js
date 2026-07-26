'use strict';
const { makeEnv, loadGas, geminiOK, gemini503, geminiStop, http, cell } = require('./gas_mocks');
const V2 = process.argv.includes('--v2');
const V3 = process.argv.includes('--v3');
const V4 = process.argv.includes('--v4');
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
  eq(r.warn, '', 'a clean bill carries no warning');
  ok(/^X-260714-101500-\d{2}$/.test(r.id), 'id format, got ' + r.id);
  eq(JSON.stringify(Object.keys(r).sort()),
     JSON.stringify(['count','fields','id','ok','status','warn']), 'return keys');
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

t('A6 two bills in one PDF -> 2 rows, -01/-02, link on the FIRST row only', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL, Object.assign({}, BILL, { invoice_no: 'INV-10', total: '250' })]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true); eq(r.count, 2);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 3);
  ok(/-01$/.test(cell(tab, 1, 'Upload ID', H)), 'row1 -01');
  ok(/-02$/.test(cell(tab, 2, 'Upload ID', H)), 'row2 -02');
  eq(cell(tab, 1, 'Photo Link', H), 'drive://b.jpg', 'link on line item 1');
  eq(cell(tab, 2, 'Photo Link', H), '', 'line item 2 left blank');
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
  ok(cell(tab, 1, 'Photo Link', CLH), 'link on line item 1');
  eq(cell(tab, 2, 'Photo Link', CLH), '', 'line item 2 left blank');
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

/* ---------- SECTION C (--v3): duplicate guard + sanity flags, v2.3 ---------- */
if (V3) require('./run_l2_v3')({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, CDH, PAY, BILL });

/* ---------- SECTION D (--v4): recitation retry + OCR rescue, v2.4 ---------- */
if (V4) require('./run_l2_v4')({ t, eq, ok, makeEnv, loadGas, geminiOK, geminiStop, http, cell, H, PAY, BILL });

console.log('----------------------------------------');
console.log('PASS ' + pass + '  FAIL ' + fail +
  '  (A' + (V2 ? '+B' : '') + (V3 ? '+C' : '') + (V4 ? '+D' : '') + ')');
process.exitCode = fail ? 1 : 0;
