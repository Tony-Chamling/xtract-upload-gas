// Mocked Google Apps Script globals so Code.gs runs in Node (L2 harness).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

function makeEnv() {
  // reads records every getRange(...).getValues() as {r,c,nr,nc} so a test can pin
  // HOW MUCH of the sheet was pulled, not just that the answer came out right.
  const calls = { fetch: [], setValue: 0, setValues: 0, appendRow: 0, reads: [], sleeps: [] };
  const lock = { acquired: 0, released: 0, nextTryLock: true };
  const docs = {};            // sheetId -> {getSheetByName, insertSheet, _tabs}
  const fetchQueue = [];      // responses popped by UrlFetchApp.fetch

  function makeTab(name) {
    const rows = [];
    function ensure(r, c) {
      while (rows.length < r) rows.push([]);
      while (rows[r-1].length < c) rows[r-1].push('');
    }
    const tab = {
      name, rows,
      getLastRow: () => rows.length,
      getMaxColumns: () => Math.max(26, ...rows.map(r => r.length)),  // real sheets start A..Z
      setFrozenRows: () => {},
      appendRow: r => { calls.appendRow++; rows.push(r.slice()); },
      getRange: (r, c, nr, nc) => ({
        setValue: v => { calls.setValue++; ensure(r, c); rows[r-1][c-1] = v; },
        setValues: vals => {
          calls.setValues++;
          for (let i = 0; i < vals.length; i++) rows[r-1+i] = vals[i].slice();
        },
        getValues: () => {
          calls.reads.push({ r, c, nr, nc });
          const out = [];
          for (let i = 0; i < nr; i++) {
            ensure(r + i, c + nc - 1);
            out.push(rows[r-1+i].slice(c-1, c-1+nc));
          }
          return out;
        }
      })
    };
    return tab;
  }
  function makeDoc() {
    const tabs = {};
    return {
      _tabs: tabs,
      getSheetByName: n => tabs[n] || null,
      insertSheet: n => (tabs[n] = makeTab(n))
    };
  }
  function folder(n) {
    return {
      createFile: b => ({ getUrl: () => 'drive://' + (b.n || n) }),
      createFolder: sub => folder(n + '/' + sub),
      getUrl: () => 'drivefolder://' + n,
      getId: () => 'fid-' + n
    };
  }

  // v3.2: the Gemini key lives in Script Properties. A test key by default, so
  // every older test still reaches Gemini; section G deletes or changes it.
  const props = { GEMINI_API_KEY: 'TEST-KEY-123' };
  const g = {
    console,
    SpreadsheetApp: { openById: id => (docs[id] = docs[id] || makeDoc()) },
    UrlFetchApp: { fetch: (url, o) => {
      // v2.4: OCR-rescue calls send multipart strings / no payload at all,
      // so parse JSON when it IS JSON and keep the raw string otherwise.
      let payload = null;
      if (o && o.payload !== undefined) {
        try { payload = JSON.parse(o.payload); } catch (e) { payload = o.payload; }
      }
      calls.fetch.push({ url, opts: o, payload });
      if (!fetchQueue.length) throw new Error('mock: fetchQueue empty');
      return fetchQueue.shift();
    } },
    ScriptApp: { getOAuthToken: () => 'mock-token' },
    Utilities: {
      base64Decode: s => s,
      newBlob: (d, m, n) => ({ d, m, n, getBytes: () => d }),
      sleep: ms => { calls.sleeps.push(ms); },
      formatDate: (d, tz, fmt) => fmt === 'yyMMdd-HHmmss' ? '260714-101500'
        : fmt === 'dd/MM/yyyy HH:mm' ? '14/07/2026 10:15'
        : fmt === 'dd/MM/yyyy' ? '14/07/2026' : ('FMT?' + fmt)
    },
    DriveApp: {
      createFolder: n => folder(n),
      getFolderById: id => folder(id)
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] || null,
      setProperty: (k, v) => { props[k] = v; }
    }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { lock.acquired++; return lock.nextTryLock; },
      releaseLock: () => { lock.released++; }
    }) },
    HtmlService: { XFrameOptionsMode: { ALLOWALL: 1 },
      createHtmlOutputFromFile: () => ({ setTitle(){return this;}, addMetaTag(){return this;}, setXFrameOptionsMode(){return this;} }) }
  };
  return { g, calls, docs, fetchQueue, lock, props };
}

function loadGas(env) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const ctx = vm.createContext(env.g);
  vm.runInContext(src, ctx, { filename: 'Code.gs' });
  return ctx;
}
const geminiOK = arr => ({ getResponseCode: () => 200, getContentText: () =>
  JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(arr) }] } }] }) });
const gemini503 = () => ({ getResponseCode: () => 503, getContentText: () => 'busy' });
// Gemini answered 200 but STOPPED itself (finishReason, empty text) — v2.4.
const geminiStop = reason => ({ getResponseCode: () => 200, getContentText: () =>
  JSON.stringify({ candidates: [{ finishReason: reason, content: { parts: [] } }] }) });
// Google's real 429 shape (quotaId copied from a live reply, 2026-09-19) — v3.0.
// perDay=true is the free-tier daily cap (20/day on 3.6); false is the per-minute one.
const gemini429 = perDay => ({ getResponseCode: () => 429, getContentText: () => JSON.stringify({
  error: { code: 429, status: 'RESOURCE_EXHAUSTED',
    message: 'You exceeded your current quota, please check your plan and billing details.',
    details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{
      quotaId: perDay ? 'GenerateRequestsPerDayPerProjectPerModel-FreeTier'
                      : 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
      quotaValue: perDay ? '20' : '10' }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '27s' }] } }) });
// Bare HTTP response for the Drive OCR REST calls — v2.4.
const http = (code, body) => ({ getResponseCode: () => code, getContentText: () => body });
const cell = (tab, rowIdx, header, headers) => tab.rows[rowIdx][headers.indexOf(header)];

module.exports = { makeEnv, loadGas, geminiOK, gemini503, gemini429, geminiStop, http, cell };
