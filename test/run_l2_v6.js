'use strict';
// SECTION F: v3.1 - checklist mode retired (Tony, 2026-09-19: "We are not feeding the
// checklist any more"). Bills and cards are the only modes. The Checklist Google Sheet,
// its rows and its Drive photo folder are NOT touched by this change.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, H, PAY, BILL }) {

t('F1 only bill and card modes remain, no checklist settings left behind', () => {
  const c = loadGas(makeEnv());
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill', 'card']));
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
  ok(/retired/i.test(r.error) && /bill/i.test(r.error) && /card/i.test(r.error), 'plain reason: ' + r.error);
  eq(env.calls.fetch.length, 0, 'no AI call');
  eq(Object.keys(env.docs).length, 0, 'no sheet opened');
  eq(folders, 0, 'no photo folder created');
});

t('F3 "nothing found" names only the Bill and Card buttons', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([]));                       // AI found nothing in the photo
  const r = c.processInvoice(PAY);
  eq(r.ok, false);
  ok(/Bill \/ Card/.test(r.error) && !/checklist/i.test(r.error), 'message: ' + r.error);
});

};
