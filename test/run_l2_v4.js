'use strict';
// SECTION D: v2.4 resilience — recitation auto-retry ladder + Drive-OCR rescue.
// Oracle values are hand-computed (1180 -> "1,180.00"; 250 -> "250.00"), never
// copied from the app's output.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, geminiStop, http, cell, H, PAY, BILL }) {

// v3.0 changed the spec here: every try is at temperature 1.0 (Gemini 3 loops below
// 1.0), so a retry is a fresh sample at 1.0, no longer a rising 0 -> 0.4 -> 0.8.
t('D1 recitation once -> auto-retry succeeds as a fresh sample at 1.0, no ERROR row', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiStop('RECITATION'), geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(env.calls.fetch.length, 2, 'exactly two Gemini calls');
  eq(env.calls.fetch[0].payload.generationConfig.temperature, 1, 'first try at 1.0');
  eq(env.calls.fetch[1].payload.generationConfig.temperature, 1, 'retry re-samples at 1.0');
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + 1 data row, no ERROR row');
  eq(cell(tab, 1, 'Status', H), 'Read - review');
  eq(cell(tab, 1, 'Total Invoice Amount', H), '1,180.00');
});

t('D2 recitation x3 -> OCR rescue reads the text, row written, marked ocr', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(
    geminiStop('RECITATION'), geminiStop('RECITATION'), geminiStop('RECITATION'),
    http(200, JSON.stringify({ id: 'tmpdoc1' })),           // Drive: upload+convert to Doc
    http(200, 'TATA STEEL\nINV-9 11/06/2026\nTotal 1180'),  // Drive: Doc exported as text
    http(204, ''),                                          // Drive: temp Doc deleted
    geminiOK([BILL]));                                      // Gemini reads the TEXT
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(env.calls.fetch.length, 7, '3 vision + 3 Drive + 1 text call');
  eq(env.calls.fetch[2].payload.generationConfig.temperature, 1, 'third try also at 1.0');
  const rescue = env.calls.fetch[6].payload;
  eq(rescue.contents[0].parts.length, 1, 'rescue call carries NO image');
  ok(/TATA STEEL/.test(rescue.contents[0].parts[0].text), 'OCR text included in prompt');
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(cell(tab, 1, 'Status', H), 'Read - review');
  eq(cell(tab, 1, 'Vendor Name', H), 'Tata Steel');
  ok(/"_src":"ocr"/.test(cell(tab, 1, 'AI Raw', H)), 'row marked as OCR-rescued');
});

t('D3 recitation x3 + OCR denied -> ERROR row with plain reason, photos kept', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(
    geminiStop('RECITATION'), geminiStop('RECITATION'), geminiStop('RECITATION'),
    http(403, 'nope'));                                     // Drive upload refused
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/recitation/i.test(r.error), 'mentions recitation: ' + r.error);
  const tab = env.docs[c.SHEET_ID]._tabs['Uploads'];
  eq(tab.rows.length, 2, 'header + 1 ERROR row');
  eq(cell(tab, 1, 'Status', H), 'ERROR');
  eq(cell(tab, 1, 'Photo Link', H), 'drive://b.jpg', 'photo still saved first');
});

t('D4 SAFETY block does NOT burn retries but still gets the OCR rescue', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(
    geminiStop('SAFETY'),                                   // one vision try only
    http(200, JSON.stringify({ id: 'tmpdoc2' })),
    http(200, 'BANSAL HARDWARE bill total 250'),
    http(204, ''),
    geminiOK([Object.assign({}, BILL, { total: '250' })]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(env.calls.fetch.length, 5, 'no pointless SAFETY retries');
  eq(cell(env.docs[c.SHEET_ID]._tabs['Uploads'], 1, 'Total Invoice Amount', H), '250.00');
});

t('D5 temp Doc is deleted even when the text export fails', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(
    geminiStop('RECITATION'), geminiStop('RECITATION'), geminiStop('RECITATION'),
    http(200, JSON.stringify({ id: 'tmpdoc3' })),
    http(500, 'boom'),                                      // export fails
    http(204, ''));                                         // delete must still fire
  const r = c.processInvoice(PAY);
  eq(r.ok, false, 'no text -> normal error path');
  const del = env.calls.fetch[5];
  ok(/files\/tmpdoc3$/.test(del.url) && del.opts.method === 'delete',
     'delete called on the temp Doc: ' + del.url);
});

};
