// Browser-side mock of google.script.run for L3 testing. Injected into the
// preview page BEFORE the app's own script runs. Controlled via:
//   window.__failPlan = { "<filename>": <timesToFailFirst> }
//   window.__sent     = [ {method, payload, t}, ... ]  (recorded calls)
window.__sent = [];
window.__failPlan = {};
window.__fakeResult = function (method, payload) {
  if (method === "processInvoice") return { ok: true, id: "X-260714-101500-42",
    status: "Read - review", count: 1,
    fields: { "Vendor Name": "Tata Steel", "Total Invoice Amount": "1,180.00",
              "Date": "11/06/2026", "Invoice No.": "INV-9", "Billed To": "VK Shah" } };
  if (method === "processChecklist") return { ok: true, id: "CL-260714-101500",
    total: 12, done: 10, notDone: 2 };
  return { ok: true, id: "V-260714-101500", count: 1,
    first: { company: "Johnson Lifts", person: "Priya" } };
};
window.google = { script: {} };
(function () {
  function makeRunner() {
    var okCb = null, failCb = null;
    var runner = {
      withSuccessHandler: function (cb) { okCb = cb; return runner; },
      withFailureHandler: function (cb) { failCb = cb; return runner; }
    };
    ["processInvoice", "processChecklist", "processCard"].forEach(function (m) {
      runner[m] = function (payload) {
        window.__sent.push({ method: m, payload: payload, t: Date.now() });
        setTimeout(function () {
          var n = payload.filename ||
                  (payload.images && payload.images[0] && payload.images[0].filename);
          if (window.__failPlan[n] > 0) {
            window.__failPlan[n]--;
            failCb(new Error("mock network failure"));
          } else {
            okCb(window.__fakeResult(m, payload));
          }
        }, 120);
      };
    });
    return runner;
  }
  Object.defineProperty(window.google.script, "run", { get: makeRunner });
})();
