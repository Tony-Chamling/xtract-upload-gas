'use strict';
// SECTION H: v3.3 - bills are read WITHOUT the forced JSON format.
// Why (2026-09-21, the office's real 15-bill PDF, VKA DEVELOPERS JUNE BILL.pdf):
//   with responseMimeType + responseSchema: 3.6 -> 1 bill of 15 (vendor ran on), 2.5 -> 0 (looped)
//   without them: 3.6 -> 15/15 bills, 15/15 totals; 2.5 (July code) -> 15/15, 15/15
//   5 verified single bills on 3.6: 58 -> 77 fields right, 8/10 -> 10/10 totals.
// v3.5: cards (the only mode that still forced it) are retired, so NO request forces it.
// Oracle values are worked out by hand from the rule, never copied from a run.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, geminiStop, http, gemini429, cell, H, PAY, BILL }) {

const tabOf = (env, c) => env.docs[c.SHEET_ID]._tabs['Uploads'];
const modelOf = call => (call.url.match(/models\/([^:]+):generateContent/) || [])[1];
const forced = call => {
  const gc = call.payload.generationConfig;
  return ('responseMimeType' in gc) || ('responseSchema' in gc);
};
// A reply the way a free-form model writes it: fenced, with the array inside.
const geminiText = text => ({ getResponseCode: () => 200, getContentText: () =>
  JSON.stringify({ candidates: [{ content: { parts: [{ text: text }] } }] }) });
// 15 bills like the June PDF: invoice numbers 101..115, totals 1000..15000.
const FIFTEEN = [];
for (let i = 1; i <= 15; i++) {
  FIFTEEN.push(Object.assign({}, BILL, { invoice_no: 'KIS-' + (100 + i), total: String(i * 1000) }));
}

t('H1 a bill read does NOT force the format, and keeps temp 1.0 / thinking off / 16384', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  const gc = env.calls.fetch[0].payload.generationConfig;
  eq('responseMimeType' in gc, false, 'no responseMimeType');
  eq('responseSchema' in gc, false, 'no responseSchema');
  eq(gc.temperature, 1);
  eq(gc.thinkingConfig.thinkingBudget, 0);
  eq(gc.maxOutputTokens, 16384);
});

t('H2 the OCR rescue read is free-form too: 4 AI calls (3 tries + rescue), none forced', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiStop('RECITATION'), geminiStop('RECITATION'), geminiStop('RECITATION'),
    http(200, JSON.stringify({ id: 'tmpdoc9' })), http(200, 'TATA STEEL INV-9 Total 1180'), http(204, ''),
    geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  const ai = env.calls.fetch.filter(f => /generateContent/.test(f.url));
  eq(ai.length, 4, 'three recitation tries + the rescue read');
  eq(ai.filter(forced).length, 0, 'no forced format on any of them');
});

t('H3 a fenced free-form reply holding 15 bills -> 15 rows, IDs -01..-15, totals in order', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiText('```json\n' + JSON.stringify(FIFTEEN, null, 2) + '\n```'));
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  const tab = tabOf(env, c);
  eq(tab.rows.length, 16, 'header + 15 rows');
  eq(cell(tab, 1, 'Invoice No.', H), 'KIS-101');
  eq(cell(tab, 15, 'Invoice No.', H), 'KIS-115');
  eq(cell(tab, 1, 'Total Invoice Amount', H), '1,000.00', 'bill 1 = 1 x 1000, Indian format');
  eq(cell(tab, 15, 'Total Invoice Amount', H), '15,000.00', 'bill 15 = 15 x 1000');
  ok(/-01$/.test(cell(tab, 1, 'Upload ID', H)), 'first id ends -01: ' + cell(tab, 1, 'Upload ID', H));
  ok(/-15$/.test(cell(tab, 15, 'Upload ID', H)), 'last id ends -15: ' + cell(tab, 15, 'Upload ID', H));
  eq(env.calls.fetch.length, 1, 'one read, no re-read');
});

t('H4 a sentence before the fenced array does not lose the bills (2 in -> 2 rows)', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiText('Here are the bills I found:\n```json\n' +
    JSON.stringify([BILL, Object.assign({}, BILL, { invoice_no: 'INV-10' })]) + '\n```'));
  eq(c.processInvoice(PAY).ok, true);
  eq(tabOf(env, c).rows.length, 3, 'header + 2 rows');
});

t('H5 the run-on re-read is free-form too: 2 calls, neither forced', () => {
  const env = makeEnv(); const c = loadGas(env);
  const runOn = Object.assign({}, BILL, { vendor_name: 'X'.repeat(150) });     // 150 > 100
  env.fetchQueue.push(geminiOK([runOn]), geminiOK([runOn]));
  c.processInvoice(PAY);
  eq(env.calls.fetch.length, 2, 'read + one re-read');
  eq(env.calls.fetch.filter(forced).length, 0, 'no forced format on either');
});

// Tester 2026-09-21: free-form prose can hold a {...} aside that is not a bill; the
// salvage path used to turn it into a blank FIRST row (the phone then showed it).
const NOTE = '{"note":"example only, not a bill"}';
const BRACKET_PROSE = 'Checked [page 1] of the file.\n';     // makes the array match fail

t('H7 parser keeps a real bill and drops a non-bill aside (2 objects in -> 1 out)', () => {
  const env = makeEnv(); const c = loadGas(env);
  const got = c.parseInvoices_(BRACKET_PROSE + NOTE + '\n' + JSON.stringify(BILL), Object.keys(c.FIELD_MAP));
  eq(got.length, 1, 'only the bill');
  eq(got[0].invoice_no, 'INV-9');
});

t('H8 end to end: the aside gives NO row; the bill is the one row and the phone headline', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiText(BRACKET_PROSE + NOTE + '\n' + JSON.stringify(BILL)));
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(tabOf(env, c).rows.length, 2, 'header + 1 row');
  eq(cell(tabOf(env, c), 1, 'Invoice No.', H), 'INV-9');
  eq(r.fields['Vendor Name'], 'Tata Steel', 'phone shows the real bill');
});

t('H9 NEGATIVE: a reply that is ONLY an aside is not a bill (parser returns nothing)', () => {
  const env = makeEnv(); const c = loadGas(env);
  eq(c.parseInvoices_(NOTE, Object.keys(c.FIELD_MAP)), null);
  eq(c.parseInvoices_('[' + NOTE + ']', Object.keys(c.FIELD_MAP)), null, 'array of asides too');
});

// Tester round 2: a bill whose EVERY key came back differently cased must stay LOUD
// (a flagged row, as before v3.3), not silently vanish from the count.
t('H10 differently-cased keys are still a bill: 1 row, flagged "Check total"', () => {
  const env = makeEnv(); const c = loadGas(env);
  eq(c.parseInvoices_('[{"Invoice_No":"A1","Vendor Name":"V"}]', Object.keys(c.FIELD_MAP)).length, 1);
  env.fetchQueue.push(geminiText('[{"Invoice_No":"A1","TOTAL":"5"}]'));
  eq(c.processInvoice(PAY).ok, true);
  eq(tabOf(env, c).rows.length, 2, 'header + 1 row - not dropped');
  eq(cell(tabOf(env, c), 1, 'Status', H), 'Check total', 'row reads blank under exact keys -> flagged');
});

t('H6 the backup model (3.6 out for the day) is free-form too', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(true), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(modelOf(env.calls.fetch[1]), 'gemini-2.5-flash');
  eq(forced(env.calls.fetch[1]), false, 'backup request has no schema');
});

};
