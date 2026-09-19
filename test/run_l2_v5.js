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

// Tester round 1: bill B2 ran on in BOTH bench runs, so a run-on tends to repeat; 3 tries
// on it would cost 15 x (0.8 + 0.2 x 3) = 21 requests/day > the free 20. One re-read only.
t('E10 run-on twice -> ONE re-read only, row kept, vendor cut to its first line, flagged', () => {
  const env = makeEnv(); const c = loadGas(env);
  const over = bill({ vendor_name: LETTERHEAD });
  env.fetchQueue.push(geminiOK([over]), geminiOK([over]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true, 'a half-good read beats an ERROR row');
  eq(env.calls.fetch.length, 2, 'each try spends the 20-a-day quota: 1 re-read, not 2');
  const tab = tabOf(env, c);
  eq(cell(tab, 1, 'Vendor Name', H), 'TATA STEEL LTD');
  eq(cell(tab, 1, 'Status', H), 'Check vendor');
  eq(r.warn, 'Check vendor', 'the phone is told to check it');
});

t('E11 run-on with no line break -> cut at 100 characters, flagged', () => {
  const env = makeEnv(); const c = loadGas(env);
  const over = bill({ vendor_name: RUN_ON });
  env.fetchQueue.push(geminiOK([over]), geminiOK([over]));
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

// Tester round 1 (BLOCKING): one global model moved checklists and cards to 3.6 too -
// never benchmarked, no run-on guard there, and they would share the bills' 20/day.
// They stay EXACTLY on the live v2.x setup until they get their own benchmark.
const CARD = { company_name: 'Johnson Lifts', contact_person: 'Priya', brand_name: '', category: 'Lifts',
  company_type: '', designation: '', mobile_1: '', mobile_2: '', landline: '', contact_email: '',
  company_email: '', address: '', website: '' };
const WHO = { pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' };

t('E14 card mode still reads with 2.5 at temperature 0 - live setup, 3.6 untouched', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  eq(c.processCard(WHO).ok, true);
  eq(modelOf(env.calls.fetch[0]), BACKUP);
  eq(env.calls.fetch[0].payload.generationConfig.temperature, 0);
});

t('E15 checklist mode still reads with 2.5 at temperature 0', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([{ task: 'Bank rec', owner: 'Asha', department: 'Accounts', deadline: 'EOD', status: 'Done' }]));
  eq(c.processChecklist(WHO).ok, true);
  eq(modelOf(env.calls.fetch[0]), BACKUP);
  eq(env.calls.fetch[0].payload.generationConfig.temperature, 0);
});

t('E16 card recitation retry keeps its old rising ladder 0 -> 0.4', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiStop('RECITATION'), geminiOK([CARD]));
  eq(c.processCard(WHO).ok, true);
  eq(env.calls.fetch.map(f => f.payload.generationConfig.temperature).join(','), '0,0.4');
});

t('E17 card mode out for the day -> plain message, no waits, 3.6 never touched', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini429(true));
  const r = c.processCard(WHO);
  eq(r.ok, false);
  ok(/daily/i.test(r.error) && /saved/i.test(r.error), 'plain reason: ' + r.error);
  eq(env.calls.fetch.map(modelOf).join(','), BACKUP, 'bills keep the whole 3.6 allowance');
  eq(env.calls.sleeps.length, 0);
});

// Tester round 2 closed this by hand; kept as a test. Same calls, waits and message as v2.9.
t('E19 card mode overloaded (503) through every wait -> same error as v2.9, no second model', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(gemini503(), gemini503(), gemini503(), gemini503(), gemini503());
  const r = c.processCard(WHO);
  eq(r.ok, false);
  eq(r.error, 'Error: Gemini HTTP 503: busy', 'v2.9 wording kept');
  eq(env.calls.fetch.map(modelOf).join(','), [BACKUP, BACKUP, BACKUP, BACKUP, BACKUP].join(','));
  eq(env.calls.sleeps.join(','), '3000,6000,12000,20000');
});

t('E18 the bill OCR rescue also runs at 1.0 on 3.6', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiStop('RECITATION'), geminiStop('RECITATION'), geminiStop('RECITATION'),
    http(200, JSON.stringify({ id: 'tmpdoc9' })), http(200, 'TATA STEEL INV-9 Total 1180'), http(204, ''),
    geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  const rescue = env.calls.fetch[6];
  eq(modelOf(rescue), MAIN);
  eq(rescue.payload.generationConfig.temperature, 1);
});

};
