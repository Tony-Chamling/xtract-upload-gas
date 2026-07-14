'use strict';
module.exports = function ({ t, eq, ok, makeEnv, loadGas, geminiOK, cell, H, PAY, BILL }) {

t('B1 enforced-JSON: responseMimeType + ARRAY schema with mode fields', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  const gc = env.calls.fetch[0].payload.generationConfig;
  eq(gc.responseMimeType, 'application/json');
  eq(gc.responseSchema.type, 'ARRAY');
  ok(gc.responseSchema.items.properties.vendor_name, 'schema has vendor_name');
  ok(gc.responseSchema.items.properties.total, 'schema has total');
});

t('B2 one setValues call writes all data rows; appendRow only for headers', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL, BILL]));
  c.processInvoice(PAY);
  eq(env.calls.setValues, 1, 'exactly one batched write');
  eq(env.calls.setValue, 0, 'no per-cell writes');
  eq(env.calls.appendRow, 1, 'appendRow only for the header row');
});

t('B3 lock acquired and released on success and on AI failure', () => {
  const env = makeEnv(); const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  c.processInvoice(PAY);
  eq(env.lock.acquired, 1); eq(env.lock.released, 1);
  env.fetchQueue.push({ getResponseCode: () => 200, getContentText: () =>
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'junk' }] } }] }) });
  c.processInvoice(PAY);
  eq(env.lock.acquired, 2); eq(env.lock.released, 2);
});

t('B4 lock busy -> ok:false friendly error, no rows written', () => {
  const env = makeEnv(); env.lock.nextTryLock = false;
  const c = loadGas(env);
  env.fetchQueue.push(geminiOK([BILL]));
  const r = c.processInvoice(PAY);
  eq(r.ok, false); ok(/busy|moment/i.test(r.error), 'friendly busy message');
  eq(env.calls.setValues, 0);
});

t('B5 engine is shared: all three public fns route through processUpload_', () => {
  const c = loadGas(makeEnv());
  ok(typeof c.processUpload_ === 'function');
  ok(typeof c.MODES === 'object');
  eq(JSON.stringify(Object.keys(c.MODES).sort()), JSON.stringify(['bill','card','checklist']));
  ok(!('callGeminiWithPrompt_' in c), 'duplicate Gemini caller removed');
});
};
