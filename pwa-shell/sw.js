/* Xtract Upload shell service worker — caches the tiny shell so the app icon
   always opens instantly; the real app inside still needs internet to send. */
var CACHE = "xtract-shell-v1";
var SHELL = ["./", "./index.html", "./config.js", "./manifest.webmanifest",
             "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }));
  self.skipWaiting();
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
                          .map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});

self.addEventListener("fetch", function (e) {
  // Network first (so shell updates arrive), cache fallback (so the icon still opens).
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      if (e.request.method === "GET" && new URL(e.request.url).origin === location.origin) {
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      }
      return res;
    }).catch(function () { return caches.match(e.request); })
  );
});
