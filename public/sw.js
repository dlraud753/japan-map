// 서비스워커: 홈 화면 앱용 캐시
//  - 앱 화면(html): 네트워크 우선, 오프라인이면 캐시
//  - JS/CSS/아이콘·버스 데이터(data/): 캐시 우선 + 백그라운드 갱신
//  - 지도 타일: 본 타일을 최대 3000장까지 캐시 (오프라인에서 다시 볼 수 있게)
const VERSION = 'v8';
const APP = `app-${VERSION}`, DATA = `data-${VERSION}`, TILES = `tiles-${VERSION}`;
const TILE_HOSTS = ['cyberjapandata.gsi.go.jp', 'server.arcgisonline.com'];
const MAX_TILES = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(['./', './manifest.webmanifest', './icons/icon-192.png', './splash.webp', './splash.jpg'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![APP, DATA, TILES].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(cacheName, max) {
  const c = await caches.open(cacheName);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}
async function cacheFirst(req, cacheName, revalidate) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  const net = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; });
  if (hit) { if (revalidate) net.catch(() => {}); return hit; }
  return net;
}
async function networkFirst(req) {
  const c = await caches.open(APP);
  // 브라우저 HTTP 캐시(최대 10분)를 건너뛰고 서버에 새 버전이 있는지 항상 확인
  try { const res = await fetch(req, { cache: 'no-cache' }); if (res.ok) c.put(req, res.clone()); return res; }
  catch { return (await c.match(req)) || (await c.match('./')) || Response.error(); }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 지도 타일 파일(PMTiles)은 범위 요청이라 브라우저에 맡김
  if (url.pathname.endsWith('.pmtiles')) return;
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(cacheFirst(req, TILES, false).finally(() => trim(TILES, MAX_TILES)));
  } else if (req.mode === 'navigate') {
    e.respondWith(networkFirst(req));
  } else if (/\/data\/.+\.json$/.test(url.pathname)) {
    e.respondWith(cacheFirst(req, DATA, true));
  } else if (url.origin === self.location.origin) {
    e.respondWith(cacheFirst(req, APP, true));
  }
});
