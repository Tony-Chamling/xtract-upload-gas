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
