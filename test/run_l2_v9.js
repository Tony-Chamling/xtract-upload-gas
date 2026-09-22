'use strict';
// SECTION I: v3.4 - vendor cards go into the BILLS file, tab "Vendor Directory".
// Why (Tony, 2026-09-21): "I want one file to check bills and vendors". Only the
// destination changed - nothing about how cards or bills are read.
// Oracle values are worked out by hand from the rule, never copied from a run.
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

const BILLS_FILE = '17ZlM2FyRx5LPGFhgHnNOXRnePFGwlfFUZDrgwmJXbI4';
const OLD_CARD_FILE = '1TBd6GP5zAz0mKNmSwXZAw6l-A0HPz2OUIn_UKAGZpvA';     // "Vendor Database"
const CARD = { company_name: 'Acme Tiles', contact_person: 'R. Sen', mobile_1: '9800000000' };
const CARD_PAY = { pin: '1234', name: 'Asha', b64: 'B64', mime: 'image/jpeg' };

t('I1 a card lands in the BILLS file, tab "Vendor Directory" (header + 1 row)', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  eq(c.processCard(CARD_PAY).ok, true);
  const tab = env.docs[BILLS_FILE] && env.docs[BILLS_FILE]._tabs['Vendor Directory'];
  ok(tab, 'Vendor Directory tab exists in the bills file');
  eq(tab.rows.length, 2, 'header + 1 card');
  eq(tab.rows[1][tab.rows[0].indexOf('Company Name')], 'Acme Tiles');
});

t('I2 the new tab gets the 20 card headers, Vendor ID first and Error last', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  c.processCard(CARD_PAY);
  const head = env.docs[BILLS_FILE]._tabs['Vendor Directory'].rows[0];
  eq(head.length, 20);
  eq(head[0], 'Vendor ID');
  eq(head[19], 'Error');
});

t('I3 bill then card in one file: each tab gets only its own row', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]), geminiOK([CARD]));
  eq(c.processInvoice(PAY).ok, true);
  eq(c.processCard(CARD_PAY).ok, true);
  const tabs = env.docs[BILLS_FILE]._tabs;
  eq(tabs['Uploads'].rows.length, 2, 'Uploads: header + 1 bill');
  eq(tabs['Vendor Directory'].rows.length, 2, 'Vendor Directory: header + 1 card');
  eq(cell(tabs['Uploads'], 1, 'Invoice No.', H), 'INV-9');
});

// The live old tab's header row as read from Drive on 2026-09-21: trailing TABs on some
// cells, L "Contact" (was Landline / Tel) and M "Email" (was Contact Email) hand-renamed,
// but every column still in CARD_HEADERS' position.
const LIVE_OLD_HEAD = ['Vendor ID\t', 'Captured At', 'Captured By', 'Company Name',
  'Brand / Trade Name', 'Category\t', 'Company Type\t', 'Contact Person', 'Designation\t',
  'Mobile 1', 'Mobile 2', 'Contact ', 'Email\t', 'Company Email', 'Address\t', 'Website\t',
  'Status\t', 'Photo Link\t', 'AI Raw', 'Error'];
function seedCardTab(env, c, head) {
  const doc = c.SpreadsheetApp.openById(BILLS_FILE);
  const tab = doc.insertSheet('Vendor Directory');
  tab.appendRow(head);
  return tab;
}

t('I5 the copied OLD tab (renamed labels, same positions) is accepted; card lands by position', () => {
  const env = makeEnv(); const c = loadGas(env);
  const tab = seedCardTab(env, c, LIVE_OLD_HEAD);
  env.fetchQueue.push(geminiOK([CARD]));
  eq(c.processCard(CARD_PAY).ok, true);
  eq(tab.rows.length, 2, 'header + the card');
  eq(tab.rows[1][3], 'Acme Tiles', 'col D = Company Name');
  eq(tab.rows[1][9], '9800000000', 'col J = Mobile 1');
});

t('I6 NEGATIVE: a REORDERED card tab is refused - nothing written, plain message', () => {
  const env = makeEnv(); const c = loadGas(env);
  const head = LIVE_OLD_HEAD.slice();
  const t9 = head[9]; head[9] = head[12]; head[12] = t9;            // swap Mobile 1 <-> Email
  const tab = seedCardTab(env, c, head);
  env.fetchQueue.push(geminiOK([CARD]));
  const r = c.processCard(CARD_PAY);
  eq(r.ok, false);
  ok(/columns don't match/.test(r.error) && /Mobile 1/.test(r.error), 'says which column: ' + r.error);
  eq(tab.rows.length, 1, 'only the header - no card written');
});

t('I4 NEGATIVE: the old "Vendor Database" file is never opened', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([CARD]));
  c.processCard(CARD_PAY);
  eq(OLD_CARD_FILE in env.docs, false, 'old card file untouched');
  eq(Object.keys(env.docs).join(','), BILLS_FILE, 'only the bills file was opened');
});

};
