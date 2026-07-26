'use strict';
// L3-ish: loads the REAL Index.html in a headless DOM (jsdom) and drives the
// actual frontend functions. Uses PDF "photos" so no canvas/native image libs
// are needed - the grouping/queue/send logic is identical for images and PDFs.
const { JSDOM } = require('jsdom');
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
function t(n, ok, extra) {
  if (ok) { pass++; console.log('PASS', n); }
  else { fail++; console.log('FAIL', n, extra !== undefined ? ('- ' + extra) : ''); }
}
const delay = ms => new Promise(r => setTimeout(r, ms));

(async function () {
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  const win = dom.window;
  await delay(50);
  const $ = id => win.document.getElementById(id);
  const pdf = name => new win.File([new win.Uint8Array([37, 80, 68, 70])], name, { type: 'application/pdf' });

  t('L1 loaded with no runtime error; new functions present',
    typeof win.pickNew === 'function' && typeof win.addFiles === 'function' && typeof win.pageLabel === 'function');

  // sign in -> home -> card mode
  win.localStorage.setItem('xt_pin', '1234');
  win.localStorage.setItem('xt_name', 'Asha');
  win.localStorage.setItem('xt_site', 'Siliguri');
  win.confirm = () => true;
  win.start();
  win.setMode('card');
  t('home shown after sign-in', !$('home').classList.contains('hidden'));
  t('camera label becomes "New card" in card mode', $('camLbl').textContent === 'New card', $('camLbl').textContent);

  // NEW card (front)
  win.attachTo = -1; win.addFiles([pdf('front.pdf')]); await delay(60);
  t('one photo -> ONE card, 1 photo',
    win.queue.length === 1 && win.queue[0].imgs.length === 1,
    'q=' + win.queue.length + ' imgs=' + (win.queue[0] && win.queue[0].imgs.length));

  // BACK side -> attach to card 0  (the headline feature)
  win.attachTo = 0; win.addFiles([pdf('back.pdf')]); await delay(60);
  t('"Back / side" attaches to SAME card (1 card, 2 photos)',
    win.queue.length === 1 && win.queue[0].imgs.length === 2,
    'q=' + win.queue.length + ' imgs=' + (win.queue[0] && win.queue[0].imgs.length));
  t('two thumbnails render inside the card',
    win.document.querySelectorAll('#queueList .cardbox .tmini').length === 2);
  t('send button reads "Send 1 card"', /Send 1 card/.test($('sendBtn').textContent), $('sendBtn').textContent);
  t('header reads "1 card ready"', /1 card ready/.test($('qCount').textContent), $('qCount').textContent);

  // remove a side works, then re-add for the send test
  win.removePhoto(0, 1); await delay(10);
  t('removing a side leaves 1 photo (card stays)', win.queue.length === 1 && win.queue[0].imgs.length === 1);
  win.attachTo = 0; win.addFiles([pdf('back.pdf')]); await delay(60);

  // SEND -> exactly ONE backend call carrying BOTH photos
  win.__sent = [];
  win.google = { script: {} };
  Object.defineProperty(win.google.script, 'run', { configurable: true, get: function () {
    let ok; const r = { withSuccessHandler: c => { ok = c; return r; }, withFailureHandler: () => r };
    ['processInvoice', 'processChecklist', 'processCard'].forEach(function (m) {
      r[m] = function (p) {
        win.__sent.push({ method: m, images: (p.images || []).map(x => x.filename) });
        setTimeout(() => ok({ ok: true, id: 'V-1', count: 1, first: { company: 'Bansal Hardware Store', person: 'Abhishek' } }), 10);
      };
    });
    return r;
  }});
  win.send(); await delay(140);
  t('send makes exactly ONE backend call', win.__sent.length === 1, 'calls=' + win.__sent.length);
  t('call is processCard with BOTH photos merged into one submission',
    win.__sent[0] && win.__sent[0].method === 'processCard' && win.__sent[0].images.length === 2,
    JSON.stringify(win.__sent[0]));
  const tickMsg = (win.document.querySelectorAll('#tickList .item .st')[0] || {}).textContent || '';
  t('result line shows merged company name', /Bansal Hardware Store/.test(tickMsg), tickMsg);

  // CRASH catcher still works
  win.onerror('Boom', 'x.js', 1, 1);
  t('crash catcher appears on a JS error', !$('crash').classList.contains('hidden'));

  // BILL mode keeps each photo a separate bill (batch preserved)
  win.backHome(); win.setMode('bill');
  win.attachTo = -1; win.addFiles([pdf('b1.pdf')]); await delay(60);
  win.attachTo = -1; win.addFiles([pdf('b2.pdf')]); await delay(60);
  t('Bill mode: two photos = two separate bills',
    win.queue.length === 2 && win.queue[0].imgs.length === 1 && win.queue[1].imgs.length === 1,
    'q=' + win.queue.length);
  t('Bill send button reads "Send 2 bills"', /Send 2 bills/.test($('sendBtn').textContent), $('sendBtn').textContent);

  // v2.4: parallel sender — BOTH records go out and BOTH finish (2 calls, all ticks green)
  win.__sent = [];
  win.send(); await delay(160);
  t('parallel send fires one call per bill', win.__sent.length === 2, 'calls=' + win.__sent.length);
  t('both bills finish done and sending unlocks',
    win.queue.every(q => q.status === 'done') && win.busy === false,
    win.queue.map(q => q.status).join(','));
  t('title shows "All done" after parallel batch', /All done/.test($('sendTitle').textContent), $('sendTitle').textContent);

  // A saved-but-FLAGGED row ("Possible duplicate" / "Check GSTIN") must reach the
  // PHONE, not just the sheet - the site person is the only one who can re-shoot
  // the bill or stop a double-send. It is still SAVED, so it stays status "done".
  win.backHome();
  win.attachTo = -1; win.addFiles([pdf('dup.pdf')]); await delay(60);
  Object.defineProperty(win.google.script, 'run', { configurable: true, get: function () {
    let ok; const r = { withSuccessHandler: c => { ok = c; return r; }, withFailureHandler: () => r };
    ['processInvoice', 'processChecklist', 'processCard'].forEach(function (m) {
      r[m] = function () {
        setTimeout(() => ok({ ok: true, id: 'X-9', count: 1, status: 'Possible duplicate',
                              warn: 'Possible duplicate', fields: { 'Vendor Name': 'Tata Steel' } }), 10);
      };
    });
    return r;
  }});
  win.send(); await delay(140);
  const fItem = win.document.querySelector('#tickList .item');
  const fTick = win.document.querySelector('#tickList .tick');
  t('flagged row is amber and NOT green, but still counts as saved',
    win.queue[0].status === 'done' && fItem.classList.contains('warn') &&
    fTick.classList.contains('warn') && !fTick.classList.contains('done'),
    win.queue[0].status + ' | ' + fItem.className + ' | ' + fTick.className);
  t('flagged tick shows "!" and the warning leads the result line',
    fTick.textContent === '!' && /^⚠ Possible duplicate/.test(win.queue[0].msg),
    fTick.textContent + ' | ' + win.queue[0].msg);
  t('title tells the person a row needs checking',
    /needs? a check/.test($('sendTitle').textContent), $('sendTitle').textContent);

  // v2.8: Upload is available in EVERY mode. Checklist used to hide it, so pin all
  // three - a regression here is invisible (the button just quietly isn't there).
  win.backHome(); win.setMode('checklist');
  t('Upload button is visible in checklist mode',
    $('uploadBtn').style.display === 'flex', 'display=' + $('uploadBtn').style.display);
  t('checklist hint warns against one multi-page PDF',
    /one page per sheet/i.test($('cardHint').textContent), $('cardHint').textContent);
  win.setMode('bill');
  t('Upload button still visible in bill mode', $('uploadBtn').style.display === 'flex');
  win.setMode('card');
  t('Upload button still visible in card mode', $('uploadBtn').style.display === 'flex');

  // A checklist file still becomes its own upload, so several pages are several
  // requests - that is what keeps a dense checklist under the token cap.
  win.backHome(); win.setMode('checklist');
  win.attachTo = -1; win.addFiles([pdf('p1.pdf'), pdf('p2.pdf')]); await delay(80);
  t('two checklist files = two separate uploads, not one merged request',
    win.queue.length === 2 && win.queue[0].imgs.length === 1 && win.queue[1].imgs.length === 1,
    'q=' + win.queue.length);

  // pageLabel (pure)
  t('pageLabel card front/back/side',
    win.pageLabel({ side: 'Back / side' }, 0) === 'front' &&
    win.pageLabel({ side: 'Back / side' }, 1) === 'back' &&
    win.pageLabel({ side: 'Back / side' }, 2) === 'side 2');
  t('pageLabel bill pg 1/2', win.pageLabel({ side: 'Page' }, 0) === 'pg 1' && win.pageLabel({ side: 'Page' }, 1) === 'pg 2');

  console.log('----------------------------------------');
  console.log('L3-DOM  PASS ' + pass + '  FAIL ' + fail);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error('DRIVER ERROR', e && e.stack || e); process.exitCode = 1; });
