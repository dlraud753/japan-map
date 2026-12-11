import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { estimateRoute } from './route-estimate.js';
import { splitRoutes } from './route-names.js';

const DATA = (import.meta.env.VITE_DATA_URL || `${import.meta.env.BASE_URL}data`).replace(/\/$/, '');
const DETAIL_ZOOM = 9;   // 이 줌부터 도도부현별 상세 노선
const STOP_ZOOM = 12;    // 이 줌부터 정류장

const TYPE_NAMES = {
  1: ['민영 노선버스', '路線バス(民営)'],
  2: ['공영 노선버스', '路線バス(公営)'],
  3: ['커뮤니티버스', 'コミュニティバス'],
  5: ['기타', 'その他'],
  9: ['여러 구분', '複数区分'],
  0: ['미상', '不明'],
};
const TYPE_HEX = { 1: '#ff9800', 2: '#2196f3', 3: '#4caf50', 5: '#9e9e9e', 9: '#e91e63' };
const TYPE_COLORS = ['match', ['get', 't'], 1, '#ff9800', 2, '#2196f3', 3, '#4caf50', 5, '#9e9e9e', 9, '#e91e63', '#bdbdbd'];
const GSI = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>';

// ---------- 지도 ----------
const JAPAN = [[128.5, 30.5], [146.0, 45.6]];
// 주소의 #줌/위도/경도가 일본 안을 가리킬 때만 그 위치에서 시작 (아니면 일본 전체)
const initialHash = (() => {
  const m = location.hash.match(/^#([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)/);
  if (!m) return false;
  const lat = +m[2], lng = +m[3];
  const ok = lng >= 122 && lng <= 154 && lat >= 20 && lat <= 46;
  if (!ok) history.replaceState(null, '', location.pathname + location.search);
  return ok;
})();
const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      std: { type: 'raster', tiles: ['https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png'], tileSize: 256, minzoom: 2, maxzoom: 18, attribution: `${GSI}（標準地図）` },
      photo: { type: 'raster', tiles: ['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'], tileSize: 256, minzoom: 2, maxzoom: 18, attribution: `${GSI}（全国最新写真）` },
      hyb_roads: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Roads &amp; labels © Esri' },
      hyb_labels: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
      rail: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      stations: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      overview: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      selection: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#dfe6ec' } },
      { id: 'base-std', type: 'raster', source: 'std' },
      { id: 'base-photo', type: 'raster', source: 'photo', layout: { visibility: 'none' } },
      // 위성지도 위 일반지도 정보(도로·지명)
      { id: 'hyb-roads', type: 'raster', source: 'hyb_roads', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.75 } },
      { id: 'hyb-labels', type: 'raster', source: 'hyb_labels', layout: { visibility: 'none' } },
      // 철도: 버스와 구분되게 흑백 줄무늬(신칸센은 남색)
      { id: 'rail-base', type: 'line', source: 'rail', layout: { visibility: 'none', 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'k'], 'shinkansen', '#1b2f66', 'jr', '#1f1f1f', '#4a4a4a'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'k'], 'shinkansen', 2.2, 1.4], 10, ['match', ['get', 'k'], 'shinkansen', 4.5, 3.5], 15, ['match', ['get', 'k'], 'shinkansen', 8, 6.5]] } },
      { id: 'rail-dash', type: 'line', source: 'rail', minzoom: 7, layout: { visibility: 'none' },
        paint: { 'line-color': '#ffffff', 'line-dasharray': [3, 3],
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 10, ['match', ['get', 'k'], 'shinkansen', 2.2, 1.8], 15, ['match', ['get', 'k'], 'shinkansen', 4, 3.5]] } },
      {
        id: 'overview-line', type: 'line', source: 'overview', maxzoom: DETAIL_ZOOM,
        layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
        paint: { 'line-color': '#e6007e', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 6, 0.9, 8.9, 1.8], 'line-opacity': 0.75 },
      },
    ],
  },
  bounds: initialHash ? undefined : JAPAN,
  minZoom: 3,
  maxBounds: [[115, 18], [160, 50]],
  hash: true,
  renderWorldCopies: false,
  maxPitch: 0,
  pitchWithRotate: false,
  localIdeographFontFamily: "'Hiragino Sans', 'Yu Gothic', 'Meiryo', 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif",
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
map.touchPitch.disable(); // 두 손가락으로 지도가 기울어지지 않게
map.once('load', () => map.setPitch(0));
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

// ---------- 유틸 ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isTouch = window.matchMedia('(pointer: coarse)').matches;
const isMobile = window.matchMedia('(max-width: 700px)').matches;
function colorFor(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x45d9f3b) >>> 0; h = (h ^ (h >>> 16)) >>> 0;
  return `hsl(${h % 360}, 85%, ${42 + (h >>> 24) % 12}%)`;
}
function addColors(fc) { for (const f of fc.features) f.properties.c = colorFor(f.properties.o || ''); return fc; }
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); }
const bi = (ja, ko) => (ko && ko !== ja ? `${esc(ja)} <span class="kor">${esc(ko)}</span>` : esc(ja));
const typeLabel = (t) => { const [ko, ja] = TYPE_NAMES[t] ?? TYPE_NAMES[0]; return `${ko} · ${ja}`; };
const knownTypes = (ts) => ts.filter((t) => t && TYPE_NAMES[t]);
const parseRoutes = (r) => { try { return typeof r === 'string' ? JSON.parse(r) : (r || []); } catch { return []; } };
// 계통별로 나눈 [이름, 구분, 한국어] 목록
const stopRoutes = (p) => splitRoutes(parseRoutes(p.r));

const svUrl = ([lng, lat]) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;
const gSearch = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
const gMapsStop = (name, pref) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} バス停 ${pref}`)}`;
const stripCorp = (s) => (s || '').replace(/[（(](株|有)[）)]|株式会社|有限会社/g, '').trim();
const openUrl = (u) => window.open(u, '_blank', 'noopener');

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.innerHTML = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

// ---------- 상태 ----------
const saved = JSON.parse(localStorage.getItem('layers') || '{}');
const show = { sat: !!saved.sat, stops: !!saved.stops, routes: !!saved.routes, rail: !!saved.rail };
let prefectures = [];
const loaded = new Map();   // code -> { routes, stops }
const loading = new Set();
let selectedOperator = null; // 노선 클릭 시 같은 회사 강조
let selectedRoute = null;    // { name, op } 정류장에서 고른 노선만 표시

const LAYER_KINDS = { routes: ['casing', 'routes', 'hl'], stops: ['stops', 'stoplabels'] };
const ids = (kind) => [...loaded.keys()].flatMap((c) => LAYER_KINDS[kind].map((l) => `${l}-${c}`));
const vis = (on) => (on ? 'visible' : 'none');

function applyVisibility() {
  const sel = !!selectedRoute;
  map.setLayoutProperty('base-photo', 'visibility', vis(show.sat));
  map.setLayoutProperty('base-std', 'visibility', vis(!show.sat));
  for (const id of ['hyb-roads', 'hyb-labels']) map.setLayoutProperty(id, 'visibility', vis(show.sat));
  for (const id of ['rail-base', 'rail-dash', 'station-dot', 'station-label']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(show.rail));
  if (show.rail) loadRail();
  map.setLayoutProperty('overview-line', 'visibility', vis(show.routes && !sel));
  for (const id of ids('routes')) map.setLayoutProperty(id, 'visibility', vis(show.routes && !sel));
  for (const id of ids('stops')) map.setLayoutProperty(id, 'visibility', vis(show.stops && !sel));
  for (const id of ['sel-casing', 'sel-line', 'sel-stops', 'sel-labels']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(sel));
  for (const k of ['sat', 'stops', 'routes', 'rail']) $(`tg-${k}`).setAttribute('aria-pressed', String(show[k]));
  localStorage.setItem('layers', JSON.stringify(show));
}

function setStatus() {
  const r = [...loaded.values()].reduce((a, v) => a + v.routes.features.length, 0);
  const s = [...loaded.values()].reduce((a, v) => a + v.stops.features.length, 0);
  const low = map.getZoom() < DETAIL_ZOOM;
  const wantData = show.routes || show.stops || selectedRoute;
  const msg = !wantData
    ? '오른쪽 위 버튼으로 노선·정류장을 켜세요 · 右上のボタンで表示'
    : low ? `확대하면 상세 노선·정류장 · 拡大すると詳細表示`
      : `노선 ${r.toLocaleString()} · 정류장 ${s.toLocaleString()}${loading.size ? ' · 불러오는 중… 読込中' : ''}`;
  $('status').textContent = msg;
  $('mini-status').textContent = msg;
}

// ---------- 오른쪽 위 버튼 ----------
for (const k of ['sat', 'stops', 'routes', 'rail']) {
  $(`tg-${k}`).addEventListener('click', () => {
    show[k] = !show[k];
    applyVisibility();
    if (k === 'stops' && show.stops && map.getZoom() < STOP_ZOOM) toast('정류장은 확대하면 보여요<br><small>停留所は拡大すると表示されます</small>');
    if (k === 'routes' && show.routes && map.getZoom() < DETAIL_ZOOM) toast('전국 노선 개요예요. 확대하면 회사별 노선이 보여요<br><small>全国の概要です。拡大すると事業者別に表示</small>');
    loadVisible();
  });
}

let railLoaded = false;
async function loadRail() {
  if (railLoaded) return;
  railLoaded = true;
  try {
    const [rail, st] = await Promise.all([getJSON(`${DATA}/rail.json`), getJSON(`${DATA}/stations.json`)]);
    map.getSource('rail').setData(rail);
    map.getSource('stations').setData(st);
  } catch (e) { console.warn('철도 데이터 없음', e); toast('철도 데이터를 불러오지 못했어요<br><small>鉄道データを読み込めません</small>'); railLoaded = false; }
}

let svMode = false;
$('tg-sv').addEventListener('click', () => {
  svMode = !svMode;
  $('tg-sv').setAttribute('aria-pressed', String(svMode));
  map.getCanvas().style.cursor = svMode ? 'crosshair' : '';
  if (svMode) toast('보고 싶은 곳을 지도에서 누르세요 → Google 스트리트뷰<br><small>地図をタップ → Googleストリートビュー</small>');
});

// 같은 이름의 정류장이 약 70m 안에 여러 개(방향별·회사별)면 점 하나로 합침
function mergeStops(fc) {
  const byName = new Map();
  for (const f of fc.features) { const n = f.properties.n; (byName.get(n) || byName.set(n, []).get(n)).push(f); }
  const out = [];
  for (const group of byName.values()) {
    const clusters = [];
    for (const f of group) {
      const [x, y] = f.geometry.coordinates;
      const kx = 111320 * Math.cos(y * Math.PI / 180);
      const c = clusters.find((cl) => Math.hypot((cl.x - x) * kx, (cl.y - y) * 110540) <= 70);
      if (c) { c.items.push(f); c.x = (c.x * (c.items.length - 1) + x) / c.items.length; c.y = (c.y * (c.items.length - 1) + y) / c.items.length; }
      else clusters.push({ x, y, items: [f] });
    }
    for (const cl of clusters) {
      const ops = new Map();
      for (const f of cl.items) {
        const p = f.properties;
        if (!ops.has(p.o)) ops.set(p.o, { o: p.o, ok: p.ok, r: [] });
        ops.get(p.o).r.push(...parseRoutes(p.r));
      }
      const types = [...new Set(cl.items.map((f) => f.properties.t))];
      const p0 = cl.items[0].properties;
      out.push({
        type: 'Feature',
        properties: { n: p0.n, nk: p0.nk, p: p0.p, t: types.length === 1 ? types[0] : 9, cnt: cl.items.length, ops: JSON.stringify([...ops.values()]) },
        geometry: { type: 'Point', coordinates: [cl.x, cl.y] },
      });
    }
  }
  return { type: 'FeatureCollection', features: out };
}

// ---------- 도도부현 데이터 지연 로딩 ----------
async function loadPref(p) {
  if (loaded.has(p.code) || loading.has(p.code)) return;
  loading.add(p.code); setStatus();
  try {
    const empty = { type: 'FeatureCollection', features: [] };
    const [routes, stops] = await Promise.all([
      p.routes ? getJSON(`${DATA}/routes/${p.code}.json`).then(addColors) : empty,
      p.stops ? getJSON(`${DATA}/stops/${p.code}.json`) : empty,
    ]);
    loaded.set(p.code, { routes, stops });
    map.addSource(`routes-${p.code}`, { type: 'geojson', data: routes, tolerance: 0.3 });
    map.addSource(`stops-${p.code}`, { type: 'geojson', data: mergeStops(stops) });
    const before = map.getLayer('sel-casing') ? 'sel-casing' : undefined;
    map.addLayer({
      id: `casing-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': 'rgba(255,255,255,0.8)', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 14, 5, 18, 9] },
    }, before);
    map.addLayer({
      id: `routes-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 14, 3, 18, 6], 'line-opacity': selectedOperator ? 0.3 : 0.95 },
    }, before);
    map.addLayer({
      id: `hl-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      filter: ['==', ['get', 'o'], selectedOperator ?? '\u0000'],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ff1744', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 14, 6, 18, 10] },
    }, before);
    map.addLayer({
      id: `stops-${p.code}`, type: 'circle', source: `stops-${p.code}`, minzoom: STOP_ZOOM,
      paint: {
        'circle-color': TYPE_COLORS,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3, 15, 6, 18, 9],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 2],
      },
    }, before);
    map.addLayer({
      id: `stoplabels-${p.code}`, type: 'symbol', source: `stops-${p.code}`, minzoom: 15.5,
      layout: {
        'text-field': ['format', ['get', 'n'], {}, '\n', {}, ['get', 'nk'], { 'font-scale': 0.85 }],
        'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-font': ['Open Sans Semibold'], 'text-optional': true,
      },
      paint: { 'text-color': '#1b2430', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.6 },
    }, before);
    applyVisibility();
    if (selectedRoute) renderSelection(false);
  } catch (e) {
    console.error(e);
  } finally {
    loading.delete(p.code); setStatus();
  }
}
function intersects(b, v) { return !(b[2] < v.getWest() || b[0] > v.getEast() || b[3] < v.getSouth() || b[1] > v.getNorth()); }
function loadVisible(force = false) {
  setStatus();
  if (!force && !(show.routes || show.stops || selectedRoute)) return;
  if (map.getZoom() < DETAIL_ZOOM - 0.5) return;
  const v = map.getBounds();
  for (const p of prefectures) if (p.bbox && intersects(p.bbox, v)) loadPref(p);
}
map.on('moveend', () => loadVisible());

// ---------- 노선 하나만 보기 ----------
// 국토수치정보 노선(N07)에는 계통 이름이 없으므로, 정류장(P11)의 계통 정보로 해당 노선의 정류장을 모으고
// 같은 회사 노선 중 그 정류장들을 따라가는 구간을 골라 경로를 추정합니다.
function routeStops(name, op) {
  const out = [];
  for (const v of loaded.values()) for (const f of v.stops.features) {
    if (op && f.properties.o !== op) continue;
    if (stopRoutes(f.properties).some((r) => r[0] === name)) out.push(f);
  }
  return out;
}
function estimateLines(stops, op) {
  const feats = [];
  for (const v of loaded.values()) for (const f of v.routes.features) if (!op || f.properties.o === op) feats.push(f);
  return estimateRoute(stops, feats);
}
function renderSelection(fit) {
  const { name, op } = selectedRoute;
  let stops = routeStops(name, op);
  if (!stops.length) stops = routeStops(name, null);
  const lines = estimateLines(stops, op);
  const color = colorFor(op || name);
  const fc = {
    type: 'FeatureCollection',
    features: [
      ...lines.map((f) => ({ type: 'Feature', properties: { kind: 'line' }, geometry: f.geometry })),
      ...mergeStops({ features: stops }).features.map((f) => ({ ...f, properties: { ...f.properties, kind: 'stop' } })),
    ],
  };
  map.getSource('selection').setData(fc);
  map.setPaintProperty('sel-line', 'line-color', color);
  const types = [...new Set(stops.flatMap((f) => stopRoutes(f.properties).filter((r) => r[0] === name).map((r) => r[1])))];
  const ko = stops.length ? stopRoutes(stops[0].properties).find((r) => r[0] === name)?.[2] : '';
  const opKo = stops[0]?.properties.ok;
  const opClean = (op || '').replace(/[（(](株|有)[）)]|株式会社|有限会社/g, '').trim();
  const q = encodeURIComponent(`${opClean} バス`);
  $('route-bar').innerHTML = `
    <div class="rb-head">
      <i class="sw" style="background:${color}"></i>
      <div class="rb-title"><b>${esc(name)}</b>${ko && ko !== name ? `<span class="kor">${esc(ko)}</span>` : ''}</div>
      <button id="rb-close" title="전체 보기 · 全体表示">✕</button>
    </div>
    <div class="rb-body">
      <div class="row"><b>운영 회사 · 運営会社</b> ${bi(op, opKo)}</div>
      ${knownTypes(types).length ? `<div class="row"><b>구분 · 区分</b> ${knownTypes(types).map(typeLabel).join(', ')}</div>` : ''}
      <div class="row"><b>정류장 · 停留所</b> ${stops.length}곳${lines.length ? '' : ' <small>(경로선 없음 · 経路線なし)</small>'}</div>
      <div class="row links"><a class="strong" href="${gSearch(`${stripCorp(op)} ${name} 時刻表`)}" target="_blank" rel="noopener">🕒 이 노선 시간표 · 時刻表</a></div>
      ${op ? `<div class="row links"><a href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener">🔎 회사 검색 · 会社を検索</a>
        <a href="https://ja.wikipedia.org/w/index.php?search=${encodeURIComponent(opClean)}" target="_blank" rel="noopener">📖 위키백과 · Wikipedia</a></div>` : ''}
      <div class="hint">노선 경로는 정류장 위치로 추정한 것이에요 · 経路は停留所の位置から推定</div>
    </div>`;
  $('route-bar').hidden = false;
  $('rb-close').onclick = clearRoute;
  if (fit && stops.length) {
    const b = new maplibregl.LngLatBounds();
    for (const f of stops) b.extend(f.geometry.coordinates);
    map.fitBounds(b, { padding: { top: 190, bottom: isMobile ? 90 : 40, left: isMobile ? 30 : 330, right: 80 }, maxZoom: 15.5, duration: 700 });
  }
}
function selectRoute(name, op) {
  selectedRoute = { name, op };
  selectOperator(null);
  popup.remove();
  applyVisibility();
  renderSelection(true);
  if (isMobile) document.body.classList.add('collapsed');
}
function clearRoute() {
  selectedRoute = null;
  $('route-bar').hidden = true;
  map.getSource('selection').setData({ type: 'FeatureCollection', features: [] });
  applyVisibility();
  setStatus();
}

// ---------- 클릭 정보 ----------
// 휴대폰에서는 말풍선 대신 화면 아래 카드로 정보 표시 (화면 밖으로 잘리지 않게)
class InfoSheet {
  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'info-sheet';
    this.el.hidden = true;
    this.el.innerHTML = '<button class="is-close" aria-label="닫기">✕</button><div class="is-body"></div>';
    document.body.appendChild(this.el);
    this.body = this.el.querySelector('.is-body');
    this.handlers = [];
    this.el.querySelector('.is-close').addEventListener('click', () => this.remove());
  }
  setLngLat() { return this; }
  setHTML(h) { this.body.innerHTML = h; this.body.scrollTop = 0; return this; }
  addTo() { this.el.hidden = false; document.body.classList.add('collapsed'); return this; }
  getElement() { return this.el; }
  isOpen() { return !this.el.hidden; }
  remove() { if (this.el.hidden) return this; this.el.hidden = true; this.handlers.forEach((f) => f()); return this; }
  on(ev, f) { if (ev === 'close') this.handlers.push(f); return this; }
}
const popup = isMobile ? new InfoSheet() : new maplibregl.Popup({ maxWidth: '340px', closeOnClick: true });
function selectOperator(name) {
  selectedOperator = name;
  for (const code of loaded.keys()) {
    map.setFilter(`hl-${code}`, ['==', ['get', 'o'], name ?? '\u0000']);
    map.setPaintProperty(`routes-${code}`, 'line-opacity', name ? 0.3 : 0.95);
  }
}
function prefName(code) { return prefectures.find((p) => p.code === code)?.name ?? code ?? ''; }
const visibleLayers = (list) => list.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');

function showStopPopup(f, lngLat) {
  const p = f.properties;
  const ops = p.ops ? parseRoutes(p.ops) : [{ o: p.o, ok: p.ok, r: parseRoutes(p.r) }];
  const picks = [];
  let total = 0;
  const sections = ops.map((op) => {
    const routes = splitRoutes(op.r);
    total += routes.length;
    const items = routes.map(([n, t, nk]) => {
      picks.push([n, op.o]);
      return `<li><button data-i="${picks.length - 1}"><i style="background:${TYPE_HEX[t] || '#bdbdbd'}"></i><span>${esc(n)}${nk && nk !== n ? ` <span class="kor">${esc(nk)}</span>` : ''}</span><small>${t ? esc((TYPE_NAMES[t] ?? TYPE_NAMES[0])[0]) : ''}</small></button></li>`;
    }).join('');
    return `<div class="opsec"><div class="opname">🚌 ${bi(op.o, op.ok)}</div>${items ? `<ul class="routes">${items}</ul>` : '<p class="hint">계통 정보 없음 · 系統情報なし</p>'}</div>`;
  }).join('');
  popup.setLngLat(lngLat).setHTML(`
    <div class="pop"><div class="kind">버스정류장 · バス停 · ${esc(prefName(p.p))}${p.cnt > 1 ? ` · 승강장 ${p.cnt}곳 통합 · のりば${p.cnt}か所` : ''}</div>
      <h3>${esc(p.n)}</h3>${p.nk && p.nk !== p.n ? `<div class="kor big">${esc(p.nk)}</div>` : ''}
      <div class="actions">
        <a href="${gMapsStop(p.n, prefName(p.p))}" target="_blank" rel="noopener">🕒 시간표·도착 <small>時刻表</small></a>
        <a href="${svUrl(lngLat)}" target="_blank" rel="noopener">🚶 스트리트뷰 <small>ストリートビュー</small></a>
      </div>
      <div class="row"><b>지나는 노선 · 経由系統</b> ${total} <small class="hint">— 고르면 그 노선만 보여요 · 選ぶと単独表示</small></div>
      <div class="opscroll">${sections}</div></div>`).addTo(map);
  popup.getElement().querySelectorAll('.routes button').forEach((btn) => {
    btn.addEventListener('click', () => selectRoute(...picks[+btn.dataset.i]));
  });
}

map.on('click', (e) => {
  if (svMode) {
    svMode = false; $('tg-sv').setAttribute('aria-pressed', 'false'); map.getCanvas().style.cursor = '';
    openUrl(svUrl([e.lngLat.lng, e.lngLat.lat]));
    return;
  }
  const pad = isTouch ? 14 : 6;
  const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
  const stopLayers = visibleLayers([...ids('stops').filter((id) => id.startsWith('stops-')), 'sel-stops']);
  const stop = stopLayers.length && map.queryRenderedFeatures(box, { layers: stopLayers })[0];
  if (stop) { showStopPopup(stop, stop.geometry.coordinates); return; }
  const st = show.rail && map.getLayer('station-dot') && map.queryRenderedFeatures(box, { layers: ['station-dot'] })[0];
  if (st) {
    const p = st.properties, lines = parseRoutes(p.lines);
    popup.setLngLat(st.geometry.coordinates).setHTML(`<div class="pop"><div class="kind">🚉 철도역 · 駅</div><h3>${esc(p.n)}駅</h3>${p.nk ? `<div class="kor big">${esc(p.nk)}역</div>` : ''}
      <div class="row"><b>노선 · 路線</b></div><ul class="plain">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <div class="actions"><a href="${svUrl(st.geometry.coordinates)}" target="_blank" rel="noopener">🚶 스트리트뷰 <small>ストリートビュー</small></a></div></div>`).addTo(map);
    return;
  }
  if (selectedRoute) return;
  const rLayers = visibleLayers([...ids('routes').filter((id) => id.startsWith('routes-')), 'overview-line']);
  const route = rLayers.length && map.queryRenderedFeatures(box, { layers: rLayers })[0];
  if (route) {
    const p = route.properties;
    const detail = route.layer.id !== 'overview-line';
    if (detail) selectOperator(p.o);
    popup.setLngLat(e.lngLat).setHTML(detail
      ? `<div class="pop"><div class="kind">버스노선 · バス路線 · ${esc(prefName(p.p))}</div>
          <h3><i class="sw" style="background:${p.c}"></i>${esc(p.o || '(不明)')}</h3>${p.ok ? `<div class="kor big">${esc(p.ok)}</div>` : ''}
          ${p.m ? `<div class="row"><b>비고 · 備考</b> ${esc(p.m)}</div>` : ''}
          <div class="row hint">이 회사 노선을 빨간색으로 강조했어요 · この事業者の路線を強調表示<br>
          정류장을 누르면 노선별로 볼 수 있어요 · 停留所をタップすると系統別に表示</div></div>`
      : `<div class="pop"><h3>전국 버스노선 · 全国バス路線</h3><div class="row hint">확대하면 회사별 노선이 보여요 · 拡大すると事業者別に表示</div></div>`).addTo(map);
    return;
  }
  const rl = show.rail && map.queryRenderedFeatures(box, { layers: ['rail-base'] })[0];
  if (rl) {
    const p = rl.properties;
    const kind = { shinkansen: '신칸센 · 新幹線', jr: 'JR', public: '공영 · 公営', private: '사철 · 私鉄', third: '제3섹터 · 第三セクター' }[p.k] || '';
    popup.setLngLat(e.lngLat).setHTML(`<div class="pop"><div class="kind">🚆 철도 · 鉄道 · ${kind}</div><h3>${esc(p.l)}</h3>${p.lk ? `<div class="kor big">${esc(p.lk)}</div>` : ''}
      <div class="row"><b>회사 · 事業者</b> ${bi(p.o, p.ok)}</div></div>`).addTo(map);
    return;
  }
  popup.remove();
  selectOperator(null);
});
popup.on('close', () => { if (selectedOperator) selectOperator(null); });
if (!isTouch) {
  map.on('mousemove', (e) => {
    const l = visibleLayers([...ids('routes').filter((id) => id.startsWith('routes-')), ...ids('stops').filter((id) => id.startsWith('stops-')), 'overview-line', 'sel-stops']);
    const hit = l.length && map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: l }).length;
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
  });
}

// ---------- 시작 화면 ----------
// 시작 화면 뒤에서 지도가 만들어질 때 화면 크기가 0으로 잡히면 위치가 북쪽(러시아 쪽)으로 밀리는 경우가 있어,
// 지도를 보여 줄 때 크기를 다시 재고 일본 전체에 맞춤
$('start').addEventListener('click', () => {
  $('splash').classList.add('hide');
  map.resize();
  if (!initialHash) map.fitBounds(JAPAN, { padding: { top: 20, bottom: isMobile ? 70 : 20, left: 20, right: 80 }, duration: 0 });
});

// ---------- 패널 ----------
document.body.classList.toggle('collapsed', isMobile);
document.querySelector('#panel header').addEventListener('click', () => document.body.classList.toggle('collapsed'));
$('search').addEventListener('click', (e) => e.stopPropagation());
$('search').addEventListener('focus', () => { document.body.classList.remove('collapsed'); loadVisible(true); });
$('pref').addEventListener('change', (e) => {
  const p = prefectures.find((x) => x.code === e.target.value);
  if (!p) return;
  if (isMobile) document.body.classList.add('collapsed');
  loadPref(p);
  map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], { padding: 40, maxZoom: 11 });
});

let searchTimer;
$('search').addEventListener('input', (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(e.target.value.trim()), 200); });
function runSearch(q) {
  const ul = $('results');
  ul.innerHTML = '';
  if (q.length < 2) return;
  const qs = q.replace(/\s+/g, '');
  const has = (a) => a && (a.includes(q) || a.replace(/\s+/g, '').includes(qs));
  const out = [], ops = new Map();
  for (const v of loaded.values()) {
    for (const f of v.stops.features) {
      const p = f.properties;
      if (out.length < 40 && (has(p.n) || has(p.nk))) out.push({ kind: '정류장 停留所', f, at: f.geometry.coordinates });
      if ((has(p.o) || has(p.ok)) && !ops.has(p.o)) ops.set(p.o, f);
    }
  }
  for (const [o, f] of [...ops].slice(0, 10)) out.unshift({ kind: '회사 事業者', op: o, f, at: f.geometry.coordinates });
  if (!out.length) {
    ul.innerHTML = `<li class="hint">${loaded.size ? '결과 없음 · 該当なし. ' : ''}지도를 확대하거나 도도부현을 고르면 그 지역에서 검색해요 · 地図を拡大するか都道府県を選択</li>`;
    return;
  }
  for (const r of out) {
    const p = r.f.properties;
    const li = document.createElement('li');
    li.innerHTML = r.op
      ? `<span class="tag">${r.kind}</span> ${bi(p.o, p.ok)}`
      : `<span class="tag">${r.kind}</span> ${bi(p.n, p.nk)} <small>${esc(p.o)}</small>`;
    li.addEventListener('click', () => {
      if (isMobile) { document.body.classList.add('collapsed'); $('search').blur(); }
      if (r.op) {
        if (!show.routes) { show.routes = true; applyVisibility(); }
        map.flyTo({ center: r.at, zoom: Math.max(map.getZoom(), 12) });
        selectOperator(r.op);
      } else {
        if (!show.stops) { show.stops = true; applyVisibility(); }
        map.flyTo({ center: r.at, zoom: 16 });
        map.once('moveend', () => showStopPopup(r.f, r.at));
      }
    });
    ul.appendChild(li);
  }
}

// ---------- 앱 설치 (안드로이드 Chrome 등) ----------
let installEvt;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('install-sec').hidden = false; });
$('install').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('install-sec').hidden = true; });

// ---------- 시작 ----------
// 'load'는 배경 타일까지 다 받아야 발생하므로, 스타일만 준비되면 바로 시작
let started = false;
async function start() {
  if (started) return;
  started = true;
  map.addLayer({ id: 'sel-casing', type: 'line', source: 'selection', filter: ['==', ['get', 'kind'], 'line'], layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 9, 18, 14] } });
  map.addLayer({ id: 'sel-line', type: 'line', source: 'selection', filter: ['==', ['get', 'kind'], 'line'], layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#e6007e', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 14, 5.5, 18, 9] } });
  map.addLayer({ id: 'sel-stops', type: 'circle', source: 'selection', filter: ['==', ['get', 'kind'], 'stop'], layout: { visibility: 'none' }, paint: { 'circle-color': '#fff', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3.5, 14, 6.5, 18, 10], 'circle-stroke-color': '#1b2430', 'circle-stroke-width': 2.2 } });
  map.addLayer({
    id: 'sel-labels', type: 'symbol', source: 'selection', filter: ['==', ['get', 'kind'], 'stop'], minzoom: 12.5,
    layout: { visibility: 'none', 'text-field': ['format', ['get', 'n'], {}, '\n', {}, ['get', 'nk'], { 'font-scale': 0.85 }], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-font': ['Open Sans Semibold'], 'text-optional': true },
    paint: { 'text-color': '#1b2430', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.8 },
  });
  map.addLayer({ id: 'station-dot', type: 'circle', source: 'stations', minzoom: 9.5, layout: { visibility: 'none' },
    paint: { 'circle-color': '#fff', 'circle-stroke-color': '#1f1f1f', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 15, 2.5], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 7] } }, 'sel-casing');
  map.addLayer({ id: 'station-label', type: 'symbol', source: 'stations', minzoom: 11.5,
    layout: { visibility: 'none', 'text-field': ['format', ['concat', '🚉', ['get', 'n']], {}, '\n', {}, ['get', 'nk'], { 'font-scale': 0.82 }], 'text-size': 13, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-font': ['Open Sans Semibold'], 'text-optional': true },
    paint: { 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 2 } }, 'sel-casing');
  applyVisibility();
  setStatus();
  try {
    prefectures = (await getJSON(`${DATA}/index.json`)).prefectures;
  } catch {
    $('nodata').hidden = false;
    return;
  }
  const sel = $('pref');
  for (const p of prefectures) sel.insertAdjacentHTML('beforeend', `<option value="${p.code}">${p.code} ${p.name}</option>`);
  getJSON(`${DATA}/overview.json`).then((fc) => map.getSource('overview').setData(fc)).catch(console.error);
  loadVisible();
}
if (map.isStyleLoaded()) start(); else map.once('styledata', start);
window.__map = map; // 디버깅용

// 홈 화면 앱(PWA): 앱 파일·버스 데이터·본 지도 타일을 기기에 캐시
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 등록 실패', e));
}
