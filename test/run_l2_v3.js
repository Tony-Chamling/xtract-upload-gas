'use strict';
// SECTION C: v2.3 office-protection mechanics — duplicate guard + sanity flags.
// Oracle GSTINs come from the vendor-quotation-analyzer skill's gstin_check.py
// selftest (known_valid list + its deliberately-broken example), NOT from this app.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, CDH, PAY, BILL }) {

const CARD = { company_name:'Bansal Hardware', contact_person:'Amit Bansal', brand_name:'',
  category:'', company_type:'', designation:'', mobile_1:'+91 98200 11111', mobile_2:'',
  landline:'', contact_email:'', company_email:'', address:'', website:'' };

t('C1 clean bill (valid GSTIN + total) stays "Read - review"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));                  // fixture GSTIN oracle-valid
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 1, 'Status', H), 'Read - review');
});

t('C2 checksum-broken GSTIN -> "Check GSTIN"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { gstin: '27AAPFU0939F1ZX' })]));
  c.processInvoice(PAY);
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 1, 'Status', H), 'Check GSTIN');
});

t('C3 empty total -> "Check total"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { total: '' })]));
  c.processInvoice(PAY);
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 1, 'Status', H), 'Check total');
});

t('C4 both wrong -> "Check GSTIN & total"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { gstin: 'BADGSTIN', total: '' })]));
  const r = c.processInvoice(PAY);
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 1, 'Status', H), 'Check GSTIN & total');
  // The phone must hear it too - the site person can still re-shoot the bill.
  eq(r.warn, 'Check GSTIN & total', 'flag reaches the phone');
  eq(r.status, 'Check GSTIN & total', 'status is the real one, not the hardcoded default');
});

t('C5 same invoice+vendor sent again -> new row "Possible duplicate", old row untouched', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { vendor_name: '  TATA  steel ' })]));
  c.processInvoice(PAY);
  const r2 = c.processInvoice(PAY);                       // spacing/case must not evade
  eq(r2.ok, true, 'phone still gets ok:true');
  eq(r2.warn, 'Possible duplicate', 'and the phone is TOLD it was a duplicate');
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(cell(tab, 1, 'Status', H), 'Read - review', 'first row untouched');
  eq(cell(tab, 2, 'Status', H), 'Possible duplicate');
});

t('C6 duplicate outranks sanity flags', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { gstin: '27AAPFU0939F1ZX', total: '' })]));
  c.processInvoice(PAY);
  c.processInvoice(PAY);
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 2, 'Status', H), 'Possible duplicate');
});

t('C7 same bill twice INSIDE one PDF -> second row flagged', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL, BILL]));            // AI returns identical bills
  c.processInvoice(PAY);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(cell(tab, 1, 'Status', H), 'Read - review');
  eq(cell(tab, 2, 'Status', H), 'Possible duplicate');
});

t('C8 blank invoice numbers are never called duplicates', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { invoice_no: '' })]));
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL, { invoice_no: '' })]));
  c.processInvoice(PAY);
  c.processInvoice(PAY);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(cell(tab, 1, 'Status', H), 'Read - review');
  eq(cell(tab, 2, 'Status', H), 'Read - review');
});

t('C9 card captured twice -> Vendor Directory row 2 "Possible duplicate"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  env.fetchQueue.push(geminiOK([CARD]));
  const r1 = c.processCard(PAY);
  const r2 = c.processCard(PAY);
  const tab = env.docs[c.CARD_SHEET_ID]._tabs['Vendor Directory'];
  eq(cell(tab, 1, 'Status', CDH), 'New - review');
  eq(cell(tab, 2, 'Status', CDH), 'Possible duplicate');
  eq(r1.warn, '', 'first card is clean');
  eq(r2.warn, 'Possible duplicate', 'the phone is told on the repeat');
});

// C11/C12 pin the v2.7 narrowing. C5/C9 above prove duplicates are still CAUGHT;
// these prove the scan stayed cheap, which is the whole point of the change and is
// otherwise invisible - a silent revert to reading every column passes C5 and C9.
t('C11 bill duplicate scan reads only the 2 key columns, not all of them', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  env.calls.reads.length = 0;                             // ignore the first upload
  c.processInvoice(PAY);
  const hist = env.calls.reads.filter(x => x.r >= 2);     // v2.9: row-1 header check is separate
  eq(hist.length, 1, 'exactly one history read per upload');
  const rd = hist[0];
  eq(rd.nc, 2, 'width = Invoice No. + Vendor Name only, got ' + rd.nc + ' of ' + H.length);
  eq(rd.c, H.indexOf('Invoice No.') + 1, 'starts at the first key column');
  eq(rd.r, 2, 'skips the header row');
});

t('C12 card scan narrows to the key span and still spots the repeat', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  env.fetchQueue.push(geminiOK([CARD]));
  c.processCard(PAY);
  env.calls.reads.length = 0;
  c.processCard(PAY);
  const rd = env.calls.reads.filter(x => x.r >= 2)[0];    // skip the row-1 header check
  // Company Name .. Contact Person are NOT adjacent, so the span is wider than 2 -
  // but it must still be a strict subset of the sheet, and cover both key columns.
  const lo = CDH.indexOf('Company Name'), hi = CDH.indexOf('Contact Person');
  eq(rd.c, lo + 1, 'starts at Company Name');
  eq(rd.nc, hi - lo + 1, 'spans exactly Company Name..Contact Person');
  ok(rd.nc < CDH.length, 'narrower than the full sheet (' + rd.nc + ' of ' + CDH.length + ')');
  eq(cell(env.docs[c.CARD_SHEET_ID]._tabs['Vendor Directory'], 2, 'Status', CDH),
     'Possible duplicate', 'narrowing did not break detection');
});

// v2.9 header guard. Rows are written by POSITION, so a sheet whose columns no
// longer line up with the code must REFUSE the write, not scramble it. The live
// header rows below were read from the real sheets on 2026-09-18 - including the
// office's hand edits (Remarks column, "PC", "Contact ", stray tabs/spaces) -
// NOT copied from the code, so the code cannot agree with itself by accident.
const LIVE_BILL_V28 = ['Upload ID','Uploaded At','Uploaded By','Site','Status','Date','Invoice No.',
  'Vendor Name','Billed To','Vendor GSTIN','Vendor PAN','Bank Name','A/c No.','IFSC',
  'Total Invoice Amount','Photo Link','AI Raw','Error','Remarks'];
const LIVE_CARD = ['Vendor ID\t','Captured At','Captured By','Company Name','Brand / Trade Name',
  'Category\t','Company Type\t','Contact Person','Designation\t','Mobile 1','Mobile 2','Contact ',
  'Email\t','Company Email        ','Address\t','Website\t','Status\t','Photo Link\t','AI Raw','        Error'];
const LIVE_CHECKLIST = ['Log ID','Date','Submitted At','PC','Task','Owner','Department','Deadline',
  'Status','Photo Link','AI Raw','Error'];
const FULL = Object.assign({}, BILL, { msme_id: 'UDYAM-WB-10-0012345', phone_1: '+91 98300 11111',
  phone_2: '', email: 'a@b.in', address: 'Strand Road' });
function seed(env, id, tabName, rows) {
  const tab = env.g.SpreadsheetApp.openById(id).insertSheet(tabName);
  rows.forEach(r => tab.rows.push(r.slice()));
  return tab;
}
function oldRow() {                                       // a real-looking v2.8 row + office note
  const r = LIVE_BILL_V28.map(() => 'x'); r[18] = 'entry complete'; return r;
}

t('C13 live v2.8 sheet NOT migrated -> upload refused, nothing written, Remarks safe', () => {
  const env = makeEnv(); const c = loadGas(env);
  const tab = seed(env, c.SHEET_ID, 'Uploads', [LIVE_BILL_V28, oldRow()]);
  env.fetchQueue.push(geminiOK([FULL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, false, 'must refuse');
  ok(/columns/i.test(r.error) && /nothing was written/i.test(r.error), 'plain reason, got ' + r.error);
  ok(/Vendor MSME ID/.test(r.error) && /column L/.test(r.error), 'names what is wrong, got ' + r.error);
  eq(tab.rows.length, 2, 'no row added');
  eq(tab.rows[1][18], 'entry complete', 'office Remarks untouched');
});

t('C14 header text typed over L..P WITHOUT inserting columns -> still refused', () => {
  const env = makeEnv(); const c = loadGas(env);
  const typed = LIVE_BILL_V28.slice();
  ['Vendor MSME ID','Vendor Phone 1','Vendor Phone 2','Vendor Email','Vendor Address']
    .forEach((h, i) => { typed[11 + i] = h; });
  const tab = seed(env, c.SHEET_ID, 'Uploads', [typed]);
  env.fetchQueue.push(geminiOK([FULL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, false, 'must refuse');
  eq(tab.rows.length, 1, 'no row added');
});

t('C15 correctly migrated sheet (5 inserted at L..P, Remarks now X, messy spacing) -> writes', () => {
  const env = makeEnv(); const c = loadGas(env);
  const hdr = H.map(h => h === 'Vendor MSME ID' ? ' vendor  msme id\t' : h).concat(['Remarks']);
  const old = hdr.map(() => ''); old[23] = 'entry complete';
  const tab = seed(env, c.SHEET_ID, 'Uploads', [hdr, old]);
  env.fetchQueue.push(geminiOK([FULL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true, 'accepted: ' + r.error);
  eq(tab.rows.length, 3);
  eq(cell(tab, 2, 'Vendor MSME ID', H), 'UDYAM-WB-10-0012345');
  eq(cell(tab, 2, 'Vendor Address', H), 'Strand Road');
  eq(cell(tab, 2, 'Total Invoice Amount', H), '1,180.00');
  eq(tab.rows[1][23], 'entry complete', 'old Remarks untouched');
  eq(tab.rows[2].length, H.length, 'new row stops before Remarks');
});

t('C16 live card + checklist sheets with hand-renamed headers are NOT blocked', () => {
  const env = makeEnv(); const c = loadGas(env);
  seed(env, c.CARD_SHEET_ID, 'Vendor Directory', [LIVE_CARD]);
  seed(env, c.CHECKLIST_SHEET_ID, 'Checklist Log', [LIVE_CHECKLIST]);
  env.fetchQueue.push(geminiOK([CARD]));
  eq(c.processCard(PAY).ok, true, 'card mode still writes');
  env.fetchQueue.push(geminiOK([{ task: 'Bank rec', owner: 'Asha', department: 'Accounts',
    deadline: 'EOD', status: 'Done' }]));
  eq(c.processChecklist({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' }).ok, true,
     'checklist mode still writes');
});

t('C17 sheet grid narrower than the code expects -> refused with the plain reason', () => {
  const env = makeEnv(); const c = loadGas(env);
  const tab = seed(env, c.SHEET_ID, 'Uploads', [LIVE_BILL_V28]);
  tab.getMaxColumns = () => 19;                           // a sheet trimmed to A..S
  env.fetchQueue.push(geminiOK([FULL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/only 19 columns/.test(r.error) && /needs 23/.test(r.error), 'grid reason, got ' + r.error);
  eq(tab.rows.length, 1);
});

t('C10 gstinLooksValid_ agrees with the oracle on all its selftest values', () => {
  const c = loadGas(makeEnv());
  ['27AAPFU0939F1ZV', '29AAGCB7383J1Z4', '24AAACC1206D1ZM'].forEach(function (g) {
    ok(c.gstinLooksValid_(g), g + ' should be valid');
  });
  ok(!c.gstinLooksValid_('27AAPFU0939F1ZX'), 'oracle bad example must fail');
  ok(c.gstinLooksValid_(''), 'empty is not an error');
  ok(c.gstinLooksValid_(' 27aapfu0939f1zv '), 'spaces + lowercase normalized');
  ok(!c.gstinLooksValid_('NOT-A-GSTIN'), 'garbage fails');
});
};
