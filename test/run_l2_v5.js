'use strict';
// SECTION E: v3.0 - Gemini 3.6 at temperature 1.0, fall back to 2.5, vendor-overflow guard.
// Why (benchmark, tools/bench_gemini.py, 2026-09-19, 5 verified bills x 2 runs):
//   3.6 @ temp 1.0 = 58 fields right, 8/10 totals, 0 loops, median 5.4 s
//   2.5 @ temp 0 (live) = 10 right, 2/10 totals, 8/10 replies looped to MAX_TOKENS, median 68 s
//   free tier caps 3.6 at 20 requests/day/project (live 429 quotaId below)
//   the misread that is left: vendor_name runs on into the letterhead (452 and 2,191 chars
//   seen) and the other fields come back blank.
// Oracle values are written out by hand, never copied from the app's output.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, gemini503, gemini429, geminiStop, http, cell, H, PAY, BILL }) {

const MAIN = 'gemini-3.6-flash', BACKUP = 'gemini-2.5-flash';
const modelOf = call => (call.url.match(/models\/([^:]+):generateContent/) || [])[1];
const tabOf = (env, c) => env.docs[c.SHEET_ID]._tabs['Uploads'];
const bill = extra => Object.assign({}, BILL, extra);
// The two run-on shapes seen live: letterhead lines, and one long line with no break.
const LETTERHEAD = 'TATA STEEL LTD\nPLOT 5, MIDC, ANDHERI EAST, MUMBAI 400093\nPH 9820000000 GSTIN 27AAACT2727Q1ZW\n' +
                   'Respected Sir, here I am submitting my bill regarding the work at your site.';   // 169 chars
const UNIT = 'K. B. N. ENTERPRISE ';                                                    // exactly 20 chars
const RUN_ON = UNIT.repeat(5) + 'project supplier Labour Contractor Fulbari Super Market Jalpaiguri-734';
const LEGIT = 'MS PAUL ENTERPRISE (STEEL STRUCTURE CONTRACTOR & FABRICATOR)';           // 60 chars, real bill

t('E1 a normal read goes to 3.6 at temperature 1.0, thinking still off', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.length, 1);
  eq(modelOf(env.calls.fetch[0]), MAIN);
  eq(env.calls.fetch[0].payload.generationConfig.temperature, 1, 'Gemini 3 docs: keep 1.0');
  eq(env.calls.fetch[0].payload.generationConfig.thinkingConfig.thinkingBudget, 0);
  ok(!/_model/.test(cell(tabOf(env, c), 1, 'AI Raw', H)), 'main model is not tagged');
});

t('E2 3.6 out for the DAY -> straight to 2.5, no waiting, row tagged with the model', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(true), geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true);
  eq(env.calls.fetch.map(modelOf).join(','), MAIN + ',' + BACKUP);
  eq(env.calls.sleeps.length, 0, 'a daily cap will not lift in 41 s - do not wait on it');
  eq(env.calls.fetch[1].payload.generationConfig.temperature, 1);
  eq(cell(tabOf(env, c), 1, 'Status', H), 'Read - review');
  ok(/"_model":"gemini-2.5-flash"/.test(cell(tabOf(env, c), 1, 'AI Raw', H)), 'office can see 2.5 read it');
});

t('E3 NEGATIVE: a per-MINUTE 429 waits and retries 3.6, no fallback', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(false), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.map(modelOf).join(','), MAIN + ',' + MAIN);
  eq(env.calls.sleeps.join(','), '3000', 'one 3 s wait');
});

t('E4 both models out for the day -> plain message, photo kept, no waiting', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(true), gemini429(true));
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/daily/i.test(r.error) && /saved/i.test(r.error), 'plain reason: ' + r.error);
  ok(!/RESOURCE_EXHAUSTED|\{/.test(r.error), 'no raw Google JSON on the phone: ' + r.error);
  eq(env.calls.fetch.length, 2);
  eq(env.calls.sleeps.length, 0);
});

t('E5 once 3.6 is out, the retries in the same upload go straight to 2.5', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(true), geminiStop('RECITATION'), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.map(modelOf).join(','), MAIN + ',' + BACKUP + ',' + BACKUP);
});

t('E6 3.6 overloaded (503) through every wait -> 2.5 reads it', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini503(), gemini503(), gemini503(), gemini503(), gemini503(), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.map(modelOf).join(','), [MAIN, MAIN, MAIN, MAIN, MAIN, BACKUP].join(','));
  eq(env.calls.sleeps.join(','), '3000,6000,12000,20000', 'the existing 3/6/12/20 s waits first');
});

t('E7 3.6 retired (404) -> 2.5 reads it', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(http(404, JSON.stringify({ error: { code: 404,
    message: 'models/gemini-3.6-flash is not found for API version v1beta' } })), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.map(modelOf).join(','), MAIN + ',' + BACKUP);
});

t('E8 NEGATIVE: a bad key (403) fails as before - the backup cannot fix that', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(http(403, JSON.stringify({ error: { code: 403, message: 'API key not valid' } })));
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  eq(env.calls.fetch.length, 1, 'no pointless second model');
  ok(/403/.test(r.error), 'keeps the HTTP code for whoever debugs it: ' + r.error);
});

t('E9 vendor ran on into the letterhead -> one fresh re-read, clean row', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([bill({ vendor_name: LETTERHEAD, total: '', gstin: '' })]), geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.length, 2);
  const tab = tabOf(env, c);
  eq(tab.rows.length, 2, 'header + ONE data row');
  eq(cell(tab, 1, 'Vendor Name', H), 'Tata Steel');
  eq(cell(tab, 1, 'Status', H), 'Read - review');
});

t('E10 run-on on every try -> row kept, vendor cut to its first line, flagged', () => {
  const env = makeEnv(); const c = loadGas(env);
  const over = bill({ vendor_name: LETTERHEAD });
  env.fetchQueue.push(geminiOK([over]), geminiOK([over]), geminiOK([over]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true, 'a half-good read beats an ERROR row');
  eq(env.calls.fetch.length, 3, 'the 3-try budget, not more');
  const tab = tabOf(env, c);
  eq(cell(tab, 1, 'Vendor Name', H), 'TATA STEEL LTD');
  eq(cell(tab, 1, 'Status', H), 'Check vendor');
  eq(r.warn, 'Check vendor', 'the phone is told to check it');
});

t('E11 run-on with no line break -> cut at 100 characters, flagged', () => {
  const env = makeEnv(); const c = loadGas(env);
  const over = bill({ vendor_name: RUN_ON });
  env.fetchQueue.push(geminiOK([over]), geminiOK([over]), geminiOK([over]));
  eq(c.processInvoice(PAY).ok, true);
  eq(cell(tabOf(env, c), 1, 'Vendor Name', H), UNIT.repeat(5).trim(), '5 x 20 chars = the first 100');
  eq(cell(tabOf(env, c), 1, 'Status', H), 'Check vendor');
});

t('E12 run-on, then a garbage reply -> keeps the run-on read, not an ERROR row', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([bill({ vendor_name: LETTERHEAD })]),
    { getResponseCode: () => 200, getContentText: () => JSON.stringify(
      { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'sorry, cannot read' }] } }] }) });
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.length, 2, 'garbage STOP ends the ladder as before');
  eq(cell(tabOf(env, c), 1, 'Status', H), 'Check vendor');
});

t('E13 NEGATIVE: a real 60-character firm name is left alone, no re-read', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([bill({ vendor_name: LEGIT })]));
  eq(c.processInvoice(PAY).ok, true);
  eq(env.calls.fetch.length, 1);
  eq(cell(tabOf(env, c), 1, 'Vendor Name', H), LEGIT);
  eq(cell(tabOf(env, c), 1, 'Status', H), 'Read - review');
});

};
