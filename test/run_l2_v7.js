'use strict';
// SECTION G: v3.2 - the Gemini key lives in Script Properties, not in Code.gs.
// Why: pasting a new Code.gs into the editor used to overwrite the key line with
// the placeholder, and every read then failed on good photos. Expected values
// below are worked out by hand from the rule, never copied from a run.
const fs = require('fs'), path = require('path');
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, H, PAY, BILL }) {

// counts every way the upload could touch Drive (getFolder_ uses one or the other)
function driveSpy(env) {
  const n = { drive: 0 };
  const byId = env.g.DriveApp.getFolderById, mk = env.g.DriveApp.createFolder;
  env.g.DriveApp.getFolderById = function (id) { n.drive++; return byId(id); };
  env.g.DriveApp.createFolder  = function (nm) { n.drive++; return mk(nm); };
  return n;
}
const LIST_BOTH = { getResponseCode: () => 200, getContentText: () => JSON.stringify({ models: [
  { name: 'models/gemini-2.5-flash' }, { name: 'models/gemini-3.6-flash' }, { name: 'models/other' }] }) };

t('G1 the read uses the key saved in Script Properties', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = 'k-123';
  const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, true, 'upload ok');
  ok(/:generateContent\?key=k-123$/.test(env.calls.fetch[0].url), 'url ends ?key=k-123: ' + env.calls.fetch[0].url);
});

t('G2 a stray space / line break around the pasted key is trimmed', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = '  k-123\n';
  const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  ok(/\?key=k-123$/.test(env.calls.fetch[0].url), 'trimmed: ' + JSON.stringify(env.calls.fetch[0].url));
});

t('G3 no key -> refused BEFORE saving: 0 Drive, 0 AI calls, 0 sheet writes', () => {
  const env = makeEnv(); delete env.props.GEMINI_API_KEY;
  const c = loadGas(env); const spy = driveSpy(env);
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/key is not set up/.test(r.error) && /Retry/.test(r.error), 'plain message: ' + r.error);
  eq(spy.drive, 0, 'no Drive folder touched');
  eq(env.calls.fetch.length, 0, 'no AI call');
  eq(Object.keys(env.docs).length, 0, 'no sheet opened');
});

t('G4 the old placeholder, or blanks, count as no key (cards too)', () => {
  ['PASTE-YOUR-GEMINI-KEY-HERE', '   ', ''].forEach(function (v) {
    const env = makeEnv(); env.props.GEMINI_API_KEY = v;
    const c = loadGas(env); const spy = driveSpy(env);
    const r = c.processCard(PAY);
    eq(r.ok, false, JSON.stringify(v));
    ok(/key is not set up/.test(r.error), 'message for ' + JSON.stringify(v));
    eq(spy.drive + env.calls.fetch.length, 0, 'nothing touched for ' + JSON.stringify(v));
  });
});

t('G5 Code.gs has no key line left for a paste to wipe', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  ok(!/\bvar\s+GEMINI_API_KEY\b/.test(src), 'no var GEMINI_API_KEY');
  ok(!/GEMINI_API_KEY\s*=\s*["']/.test(src), 'no GEMINI_API_KEY = "..."');
  eq(typeof loadGas(makeEnv()).GEMINI_API_KEY, 'undefined', 'no global');
});

t('G6 wrong PIN is answered first - a stranger learns nothing about the setup', () => {
  const env = makeEnv(); delete env.props.GEMINI_API_KEY;
  const c = loadGas(env);
  const r = c.processInvoice(Object.assign({}, PAY, { pin: '9999' }));
  eq(r.ok, false); ok(/PIN/.test(r.error) && !/key/i.test(r.error), 'PIN message only: ' + r.error);
});

t('G7 a network error quoting the URL never shows the key on the phone', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = 'k-SECRET-9';
  const c = loadGas(env);
  env.g.UrlFetchApp.fetch = function (url) { throw new Error('Address unavailable: ' + url); };
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(r.error.indexOf('k-SECRET-9') < 0, 'key hidden: ' + r.error);
  ok(/\[key hidden\]/.test(r.error), 'says it was hidden');
});

t('G8 testGeminiKey: not set -> NOT SET, no call to Google', () => {
  const env = makeEnv(); delete env.props.GEMINI_API_KEY;
  const c = loadGas(env);
  const m = c.testGeminiKey();
  ok(/^NOT SET/.test(m), m); eq(env.calls.fetch.length, 0);
});

t('G9 testGeminiKey: good key -> OK via the FREE model list (no reading quota spent)', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = 'k-SECRET-9';
  const c = loadGas(env);
  env.fetchQueue.push(LIST_BOTH);
  const m = c.testGeminiKey();
  ok(/^OK/.test(m), m);
  eq(env.calls.fetch.length, 1, 'one call');
  ok(/\/v1beta\/models\?/.test(env.calls.fetch[0].url) && !/generateContent/.test(env.calls.fetch[0].url), 'model list, not a read');
  eq(env.calls.fetch[0].payload, null, 'nothing sent');
  ok(m.indexOf('k-SECRET-9') < 0, 'key never printed');
});

t('G10 testGeminiKey: 3.6 gone from the list -> says so by name', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = 'k-1';
  const c = loadGas(env);
  env.fetchQueue.push({ getResponseCode: () => 200, getContentText: () =>
    JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash' }] }) });
  const m = c.testGeminiKey();
  ok(/^KEY WORKS/.test(m) && /gemini-3\.6-flash/.test(m) && !/gemini-2\.5-flash/.test(m), m);
});

t('G11 testGeminiKey: rejected key / no network -> plain answer, key never printed', () => {
  const env = makeEnv(); env.props.GEMINI_API_KEY = 'k-SECRET-9';
  const c = loadGas(env);
  env.fetchQueue.push({ getResponseCode: () => 400, getContentText: () => 'API key not valid' });
  const m1 = c.testGeminiKey();
  ok(/^KEY REJECTED/.test(m1) && /HTTP 400/.test(m1) && /10 characters/.test(m1), m1);   // 'k-SECRET-9' = 10 chars
  env.g.UrlFetchApp.fetch = function (url) { throw new Error('Address unavailable: ' + url); };
  const m2 = c.testGeminiKey();
  ok(/^COULD NOT REACH/.test(m2) && m2.indexOf('k-SECRET-9') < 0, m2);
  ok(m1.indexOf('k-SECRET-9') < 0, 'm1 hides key');
});

};
