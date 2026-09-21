'use strict';
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

// v3.3: bills no longer force the format (see SECTION H); cards still do.
t('B1 enforced-JSON (cards): responseMimeType + ARRAY schema with mode fields', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([{ company_name: 'Acme' }]));
  c.processCard({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' });
  const gc = env.calls.fetch[0].payload.generationConfig;
  eq(gc.responseMimeType, 'application/json');
  eq(gc.responseSchema.type, 'ARRAY');
  ok(gc.responseSchema.items.properties.company_name, 'schema has company_name');
  ok(gc.responseSchema.items.properties.contact_person, 'schema has contact_person');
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

// v3.1: checklist mode retired (2026-09-19) - bills and cards are the only modes.
t('B5 engine is shared: both public fns route through processUpload_', () => {
  const c = loadGas(makeEnv());
  ok(typeof c.processUpload_ === 'function');
  ok(typeof c.MODES === 'object');
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill','card']));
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

t('B7 card front+back -> ONE merged row, both links, +91 written as text', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([{ company_name:'Bansal Hardware Store', contact_person:'Abhishek Agarwal',
    brand_name:'', category:'Construction Material', company_type:'', designation:'',
    mobile_1:'+91 7358 098498', mobile_2:'+91 9933 545312', landline:'', contact_email:'',
    company_email:'', address:'Chunnavati More, Fulbari, Siliguri', website:'' }]));
  const r = c.processCard({ pin:'1234', name:'Asha', images:[
    { b64:'FRONT', mime:'image/jpeg', filename:'front.jpg' },
    { b64:'BACK',  mime:'image/jpeg', filename:'back.jpg'  } ] });
  eq(r.ok, true); eq(r.count, 1); eq(r.first.company, 'Bansal Hardware Store');
  const tab = env.docs[c.CARD_SHEET_ID]._tabs['Vendor Directory'];
  eq(tab.rows.length, 2, 'header + exactly one merged row');
  ok(/^V-260714-101500$/.test(cell(tab, 1, 'Vendor ID', c.CARD_HEADERS)), 'single merged card -> unsuffixed id');
  eq(cell(tab, 1, 'Photo Link', c.CARD_HEADERS), 'drivefolder://Xtract Business Cards/V-260714-101500', 'one clickable folder link holding both sides');
  eq(cell(tab, 1, 'Mobile 1', c.CARD_HEADERS), "'+91 7358 098498", '+91 as text, no #ERROR!');
  eq(cell(tab, 1, 'Mobile 2', c.CARD_HEADERS), "'+91 9933 545312", '+91 as text, no #ERROR!');
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  eq(parts.length, 3, '1 text + 2 image parts');
  ok(/EXACTLY ONE object/.test(parts[0].text), 'merge prompt used');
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
  env.fetchQueue.push(geminiOK([{ company_name:'Solo', contact_person:'X', brand_name:'', category:'',
    company_type:'', designation:'', mobile_1:'', mobile_2:'', landline:'', contact_email:'',
    company_email:'', address:'', website:'' }]));
  c.processCard({ pin:'1234', name:'A', images:[{ b64:'ONE', mime:'image/jpeg', filename:'one.jpg' }] });
  const parts = env.calls.fetch[0].payload.contents[0].parts;
  eq(parts.length, 2, '1 text + 1 image');
  ok(/ONE OR MORE business cards/i.test(parts[0].text), 'normal card prompt for a single photo');
});
};
