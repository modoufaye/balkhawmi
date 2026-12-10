/* Service worker : l'application fonctionne hors connexion.
   Stratégie « réseau d'abord » : avec internet on prend toujours la dernière version,
   sans internet (ou réseau trop lent) on utilise la copie enregistrée.
   Pensez à changer CACHE à chaque mise à jour des fichiers. */
const CACHE = 'omar-chantiers-v60';
const ASSETS = [
  './', './index.html', './styles.css?v=60', './app.js?v=60', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const key = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Une requête de navigation ne peut pas être recopiée avec des options : on demande index.html par son adresse.
    const network = fetch(req.mode === 'navigate' ? new URL('./index.html', location).href : req.url, { cache: 'no-store' }).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    // Réseau lent : au bout de 4 s on sert la copie enregistrée (si elle existe).
    const timeout = new Promise((resolve) => setTimeout(resolve, 4000));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
      const cached = await cache.match(key);
      return cached || await network;
    } catch (err) {
      const cached = await cache.match(key);
      if (cached) return cached;
      throw err;
    }
  })());
});
