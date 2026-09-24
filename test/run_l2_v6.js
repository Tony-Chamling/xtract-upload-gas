'use strict';
// SECTION F: v3.1 - checklist mode retired (Tony, 2026-09-19: "We are not feeding the
// checklist any more"). v3.5 also retired cards (see SECTION I), so bills are the only
// mode. The Checklist Google Sheet, its rows and its Drive photo folder are NOT touched.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, H, PAY, BILL }) {

t('F1 only the bill mode remains, no checklist settings left behind', () => {
  const c = loadGas(makeEnv());
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill']));
  ['CHECKLIST_SHEET_ID', 'CHECKLIST_TAB', 'CHECKLIST_HEADERS', 'CHECKLIST_PROMPT', 'CHECKLIST_FIELD_MAP']
    .forEach(function (name) { eq(typeof c[name], 'undefined', name + ' removed'); });
});

t('F2 an OLD phone page calling processChecklist gets a plain answer - nothing saved or read', () => {
  const env = makeEnv(); const c = loadGas(env);
  let folders = 0;
  const makeFolder = env.g.DriveApp.createFolder;
  env.g.DriveApp.createFolder = function (n) { folders++; return makeFolder(n); };
  const r = c.processChecklist({ pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' });
  eq(r.ok, false);
  ok(/checklist/i.test(r.error) && /retired/i.test(r.error) && /only bills/i.test(r.error), 'plain reason: ' + r.error);
  eq(env.calls.fetch.length, 0, 'no AI call');
  eq(Object.keys(env.docs).length, 0, 'no sheet opened');
  eq(folders, 0, 'no photo folder created');
});

t('F3 "nothing found" names no retired button (no checklist, no card)', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([]));                       // AI found nothing in the photo
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/Nothing found/.test(r.error) && /bill/i.test(r.error) && !/checklist|card/i.test(r.error),
    'message: ' + r.error);
});

};
