/* Cache để mở app khi không có mạng. Chỉ cache file của app; dữ liệu thu chi nằm trong localStorage và Supabase, không qua đây. */
var V = 'thuchi-v2';
var CORE = ['./', 'index.html', 'config.js', 'sync-supabase.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'fonts/dv-regular.ttf', 'fonts/dv-bold.ttf'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(V).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.hostname.endsWith('supabase.co')) return;  // dữ liệu: luôn đi thẳng mạng
  var cdn = /(^|\.)(jsdelivr\.net|googleapis\.com|gstatic\.com)$/.test(u.hostname);
  if (u.origin !== location.origin && !cdn) return;
  e.respondWith(fetch(e.request, u.origin === location.origin ? { cache: 'no-cache' } : undefined).then(function (r) {
    if (r.ok || r.type === 'opaque') { var cp = r.clone(); caches.open(V).then(function (c) { c.put(e.request, cp); }); }
    return r;
  }).catch(function () { return caches.match(e.request).then(function (m) { return m || (e.request.mode === 'navigate' ? caches.match('index.html') : Promise.reject()); }); }));
});
