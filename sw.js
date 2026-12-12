/* FileForge service worker.
   - HTML, our own JS and CSS: network first, so a new deploy reaches people as soon as they are online.
   - vendor libraries and icons: cache first (pinned versions), refreshed in the background.
   - Only same-origin GET requests without a query string are touched. User files never go through
     the network at all, so there is nothing of the user's to cache. */
const VERSION = 'ff-2026-12-12-28';
const CACHE = 'fileforge-' + VERSION;

const SHELL = [
  './', './index.html', './help.html', './style.css', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.ico',
  './js/app.js', './js/i18n.js', './js/converters.js', './js/tools.js',
  './js/tiff.js', './js/pdfcrypt.js',
  './fonts/tajawal-ar-400.woff2', './fonts/tajawal-ar-500.woff2', './fonts/tajawal-ar-700.woff2',
  './fonts/tajawal-lt-400.woff2', './fonts/tajawal-lt-500.woff2', './fonts/tajawal-lt-700.woff2',
  './fonts/tajawal-400.ttf', './fonts/tajawal-700.ttf',
  './vendor/pdf.min.js', './vendor/pdf.worker.min.js', './vendor/pdf-lib.min.js',
  './vendor/fontkit.umd.min.js', './vendor/fflate.min.js', './vendor/marked.min.js',
  './vendor/mammoth.browser.min.js', './vendor/xlsx.core.min.js'
];

const NETWORK_FIRST = /(\/|\/index\.html|\/style\.css|\/js\/.*\.js|\/sw\.js)$/;

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.search) return;

  if (req.mode === 'navigate') {
    /* Only the home page is stored under the home page's key. Every navigation used to be
       written there, so opening Help once left its text in the cache and the app opened
       to the Help page when there was no signal. */
    const home = /\/$|\/index\.html$/.test(url.pathname);
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok && home) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(home ? './index.html' : req).then(function (hit) {
          return hit || caches.match('./index.html') || Response.error();
        });
      })
    );
    return;
  }

  const networkFirst = NETWORK_FIRST.test(url.pathname);
  if (networkFirst) {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return caches.match(req).then(function (hit) { return hit || Response.error(); }); })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      const net = fetch(req).then(function (res) {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit || Response.error(); });
      return hit || net;
    })
  );
});
