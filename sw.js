const CACHE = "santas-ar-hunt-v12";
const ASSETS = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/config.js",
  "./js/app.js",
  "./js/jsQR.min.js",
  "./js/qrcode.min.js",
  "./manifest.webmanifest",
  "./version.txt",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./audio/start.mp3",
  "./audio/clue-1.mp3",
  "./audio/clue-2.mp3",
  "./audio/clue-3.mp3",
  "./audio/finale.mp3",
  "./audio/yay.mp3",
  "./audio/redirect.mp3",
  "./audio/already.mp3"
];

function cacheable(response) {
  return response && response.ok && response.status === 200;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(ASSETS.map((url) =>
        fetch(url).then((response) => {
          if (cacheable(response)) return cache.put(url, response);
          return undefined;
        }).catch(() => undefined)
      ))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (cacheable(response)) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || Promise.reject(new Error("offline"))))
  );
});
