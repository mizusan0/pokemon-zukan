// Service Worker: アプリ本体はオフラインで起動、画像は初回表示時にキャッシュ。
const VER = 'v2.0.0';
const SHELL_CACHE = 'shell-' + VER;
const IMG_CACHE = 'img-v1';            // 画像は版をまたいで保持
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/db.js', 'js/import.js',
  'js/xlsx.js', 'js/rules.js', 'js/pokeapi.js', 'data/pokedex.json', 'icons/dreamball.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
const IMG_HOSTS = [['raw.githubusercontent.com', '/PokeAPI/sprites/'], ['cdn.jsdelivr.net', '/gh/PokeAPI/sprites@']];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (IMG_HOSTS.some(([h, p]) => url.host === h && url.pathname.startsWith(p)) || (url.origin === location.origin && url.pathname.includes('/img/home/'))) {
    e.respondWith(imageStrategy(req));
    return;
  }
  if (url.origin === location.origin && !url.pathname.endsWith('/data/details.json')) e.respondWith(shellStrategy(req));
});

async function imageStrategy(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  // CORS で取得して「不透明レスポンスの容量水増し」を避ける
  const same = new URL(req.url).origin === location.origin;
  const res = await fetch(same ? req : new Request(req.url, { mode: 'cors', credentials: 'omit' }));
  if (res.ok) cache.put(req.url, res.clone());   // 404等はキャッシュしない
  return res;
}
async function shellStrategy(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
  if (hit) { net.catch(() => 0); return hit; }       // キャッシュ優先、裏で更新
  const r = await net;
  if (r) return r;
  if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
  return Response.error();
}
