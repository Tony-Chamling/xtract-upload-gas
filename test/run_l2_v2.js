'use strict';
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

// B1 (cards forced the JSON format) removed in v3.5 with card mode; bills never do (H1).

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

// v3.1 checklist and v3.5 card modes retired - bills are the only mode left.
t('B5 engine: processInvoice routes through processUpload_; bill is the only mode', () => {
  const c = loadGas(makeEnv());
  ok(typeof c.processUpload_ === 'function');
  ok(typeof c.MODES === 'object');
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill']));
  ok(!('callGeminiWithPrompt_' in c), 'duplicate Gemini caller removed');
});

/* ---------- v2.1: #ERROR! guard + multi-photo merge ---------- */

t('B6 safeCell_ guards only formula-triggering values (hand-listed)', () => {
  const c = loadGas(makeEnv());
  eq(c.safeCell_('+91 9933 545312'), "'+91 9933 545312", 'plus guarded');
  eq(c.safeCell_('=SUM(A1)'), "'=SUM(A1)", 'equals guarded');
  eq(c.safeCell_('-500'), "'-500", 'minus guarded');
  eq(c.safeCell_('@handle'), "'@handle", 'at guarded');
  eq(c.safeCell_('info@frengineering.in'), 'info@frengineering.in', 'email untouched');
  eq(c.safeCell_('Bansal Hardware Store'), 'Bansal Hardware Store', 'text untouched');
  eq(c.safeCell_(''), '', 'empty stays empty');
  eq(c.safeCell_(null), '', 'null -> empty');
});

// v3.5: was a card front+back test; the same engine paths, now through a 2-page bill.
t('B7 bill 2 pages -> ONE row, ONE folder link for both pages, +91 written as text', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([Object.assign({}, BILL,
    { phone_1: '+91 7358 098498', phone_2: '+91 9933 545312' })]));
  const r = c.processInvoice({ pin:'1234', name:'Ramesh', site:'Andheri', images:[
    { b64:'P1', mime:'image/jpeg', filename:'p1.jpg' },
    { b64:'P2', mime:'image/jpeg', filename:'p2.jpg' } ] });
  eq(r.ok, true); eq(r.count, 1);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + exactly one merged row');
  const id = cell(tab, 1, 'Upload ID', H);
  ok(/^X-260714-101500-\d\d$/.test(id), 'single merged bill -> no -01 suffix: ' + id);
  eq(cell(tab, 1, 'Photo Link', H), 'drivefolder://Xtract Invoice Photos/' + id, 'one clickable folder link holding both pages');
  eq(cell(tab, 1, 'Vendor Phone 1', H), "'+91 7358 098498", '+91 as text, no #ERROR!');
  eq(cell(tab, 1, 'Vendor Phone 2', H), "'+91 9933 545312", '+91 as text, no #ERROR!');
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  ok(parts[1].inline_data && parts[2].inline_data, 'two image parts present');
});

t('B8 bill 2 pages -> ONE merged bill row, merge prompt', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([{ date:'11/06/2026', invoice_no:'INV-9', vendor_name:'Tata Steel',
    billed_to:'VK Shah', gstin:'', pan:'', bank_name:'SBI', account_no:'123', ifsc:'SBIN0001', total:'1180' }]));
  const r = c.processInvoice({ pin:'1234', name:'Ramesh', site:'Andheri', images:[
    { b64:'P1', mime:'image/jpeg', filename:'p1.jpg' },
    { b64:'P2', mime:'image/jpeg', filename:'p2.jpg' } ] });
  eq(r.ok, true); eq(r.count, 1);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + one merged bill row');
  eq(cell(tab, 1, 'Total Invoice Amount', H), '1,180.00');
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  eq(parts.length, 3, '1 text + 2 image parts');
  ok(/ONE SINGLE invoice/i.test(parts[0].text), 'bill merge prompt used');
});

t('B9 single-photo (old shape) still 1 image part + normal prompt', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);                         // PAY uses b64, no images[]
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  eq(parts.length, 2, '1 text + 1 image (back-compat)');
  ok(/ONE OR MORE vendor invoices/i.test(parts[0].text), 'normal prompt, not merge');
});

t('B10 images:[single] uses normal prompt (merge only at 2+)', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice({ pin:'1234', name:'A', site:'S', images:[{ b64:'ONE', mime:'image/jpeg', filename:'one.jpg' }] });
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  eq(parts.length, 2, '1 text + 1 image');
  ok(/ONE OR MORE vendor invoices/i.test(parts[0].text), 'normal bill prompt for a single photo');
});
};
