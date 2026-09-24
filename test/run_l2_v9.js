'use strict';
// SECTION I: v3.5 - card mode retired (Tony, 2026-09-22). Bills are the only mode.
// Why: 3 cards ever, all Tony's own July tests; no office use in 2 months. v3.4 (cards
// into the bills file) was built and pushed but dropped before deploy.
// The old "Vendor Database" sheet, its rows and the card photo folder are NOT touched.
// Oracle values are worked out by hand from the rule, never copied from a run.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

const BILLS_FILE = '17ZlM2FyRx5LPGFhgHnNOXRnePFGwlfFUZDrgwmJXbI4';
const OLD_CARD_FILE = '1TBd6GP5zAz0mKNmSwXZAw6l-A0HPz2OUIn_UKAGZpvA';     // "Vendor Database"

t('I1 an OLD phone page calling processCard gets a plain answer - nothing saved or read', () => {
  const env = makeEnv(); const c = loadGas(env);
  let folders = 0;
  const makeFolder = env.g.DriveApp.createFolder;
  env.g.DriveApp.createFolder = function (n) { folders++; return makeFolder(n); };
  const r = c.processCard({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' });
  eq(r.ok, false);
  ok(/^Card upload has been retired/.test(r.error) && /only bills/.test(r.error), 'plain reason: ' + r.error);
  eq(env.calls.fetch.length, 0, 'no AI call');
  eq(Object.keys(env.docs).length, 0, 'no sheet opened');
  eq(folders, 0, 'no photo folder created');
});

t('I2 no card settings left behind (and no forced-format helper)', () => {
  const c = loadGas(makeEnv());
  ['CARD_SHEET_ID', 'CARD_TAB', 'CARD_HEADERS', 'CARD_PROMPT', 'CARD_MERGE_PROMPT',
   'CARD_FIELD_MAP', 'LEGACY_AI', 'arraySchema_']
    .forEach(function (name) { eq(typeof c[name], 'undefined', name + ' removed'); });
});

t('I3 NEGATIVE: a bill upload touches only the bills file and its Uploads tab', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  eq(c.processInvoice(PAY).ok, true);
  eq(Object.keys(env.docs).join(','), BILLS_FILE, 'only the bills file opened');
  eq(OLD_CARD_FILE in env.docs, false, 'old card file untouched');
  eq(Object.keys(env.docs[BILLS_FILE]._tabs).join(','), 'Uploads', 'no Vendor Directory tab made');
});

t('I4 the phone still gets the bill result shape (fields + count), no card "first"', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.count, 1);
  eq(r.fields['Vendor Name'], 'Tata Steel');
  eq('first' in r, false, 'card-only result field gone');
});

};
