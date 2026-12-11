import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';

const DATA = (import.meta.env.VITE_DATA_URL || `${import.meta.env.BASE_URL}data`).replace(/\/$/, '');
const DETAIL_ZOOM = 9;   // 이 줌부터 도도부현별 상세 노선
const STOP_ZOOM = 12;    // 이 줌부터 정류장

const TYPE_NAMES = { 1: '노선버스(민영)', 2: '노선버스(공영)', 3: '커뮤니티버스', 5: '기타', 9: '혼합', 0: '미상' };
const TYPE_COLORS = ['match', ['get', 't'], 1, '#ff9800', 2, '#2196f3', 3, '#4caf50', 5, '#9e9e9e', 9, '#e91e63', '#bdbdbd'];

// ---------- 배경지도 ----------
const BASEMAPS = {
  gsi: {
    label: '항공사진 (국토지리원)',
    tiles: ['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'],
    minzoom: 2, maxzoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル（全国最新写真）</a>',
  },
  esri: {
    label: '위성영상 (Esri)',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    minzoom: 0, maxzoom: 19,
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
  pale: {
    label: '일반지도 (국토지리원 담색)',
    tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
    minzoom: 5, maxzoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル（淡色地図）</a>',
  },
};

const sources = {};
const baseLayers = [];
for (const [id, b] of Object.entries(BASEMAPS)) {
  sources[`base-${id}`] = { type: 'raster', tiles: b.tiles, tileSize: 256, minzoom: b.minzoom, maxzoom: b.maxzoom, attribution: b.attribution };
  baseLayers.push({ id: `base-${id}`, type: 'raster', source: `base-${id}`, layout: { visibility: id === 'gsi' ? 'visible' : 'none' } });
}
sources.labels = {
  type: 'raster', tileSize: 256, maxzoom: 19,
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
  attribution: 'Labels © Esri',
};
sources.overview = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };

const map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources,
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#0b1a26' } },
      ...baseLayers,
      { id: 'labels', type: 'raster', source: 'labels', layout: { visibility: 'none' } },
      {
        id: 'overview-line', type: 'line', source: 'overview', maxzoom: DETAIL_ZOOM,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffd54f', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 6, 0.9, 8.9, 1.8], 'line-opacity': 0.8 },
      },
    ],
  },
  center: [137.5, 37.5],
  zoom: 4.6,
  minZoom: 3,
  maxBounds: [[115, 18], [160, 50]],
  hash: true,
  localIdeographFontFamily: "'Hiragino Sans', 'Yu Gothic', 'Meiryo', 'Noto Sans JP', sans-serif",
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl(), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right');

// ---------- 유틸 ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function colorFor(name) {
  // FNV-1a 해시 → 사업자별로 고르게 흩어진 밝은 색
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x45d9f3b) >>> 0; h = (h ^ (h >>> 16)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue}, 95%, ${55 + (h >>> 24) % 15}%)`;
}
function addColors(fc) { for (const f of fc.features) f.properties.c = colorFor(f.properties.o || ''); return fc; }
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); }
const $ = (id) => document.getElementById(id);
const isTouch = window.matchMedia('(pointer: coarse)').matches;

// ---------- 상태 ----------
let prefectures = [];
const loaded = new Map();   // code -> { routes, stops } (FeatureCollection)
const loading = new Set();
let selectedOperator = null;
const routeLayerIds = () => [...loaded.keys()].map((c) => `routes-${c}`);
const stopLayerIds = () => [...loaded.keys()].map((c) => `stops-${c}`);

function setStatus() {
  const n = loaded.size;
  const r = [...loaded.values()].reduce((a, v) => a + v.routes.features.length, 0);
  const s = [...loaded.values()].reduce((a, v) => a + v.stops.features.length, 0);
  const z = map.getZoom() < DETAIL_ZOOM;
  $('mini-status').textContent = z ? '확대하면 상세 노선' : `노선 ${r.toLocaleString()} · 정류장 ${s.toLocaleString()}${loading.size ? ' · 불러오는 중' : ''}`;
  $('status').textContent = z
    ? `전국 개요 표시 중 (줌 ${DETAIL_ZOOM} 이상에서 상세 노선·정류장)`
    : `불러온 도도부현 ${n}곳 · 노선 ${r.toLocaleString()} · 정류장 ${s.toLocaleString()}${loading.size ? ' · 불러오는 중…' : ''}`;
}

// ---------- 도도부현 데이터 지연 로딩 ----------
async function loadPref(p) {
  if (loaded.has(p.code) || loading.has(p.code)) return;
  loading.add(p.code); setStatus();
  try {
    const [routes, stops] = await Promise.all([
      p.routes ? getJSON(`${DATA}/routes/${p.code}.json`).then(addColors) : { type: 'FeatureCollection', features: [] },
      p.stops ? getJSON(`${DATA}/stops/${p.code}.json`) : { type: 'FeatureCollection', features: [] },
    ]);
    loaded.set(p.code, { routes, stops });
    map.addSource(`routes-${p.code}`, { type: 'geojson', data: routes, tolerance: 0.3 });
    map.addSource(`stops-${p.code}`, { type: 'geojson', data: stops });
    const showRoutes = $('show-routes').checked ? 'visible' : 'none';
    const showStops = $('show-stops').checked ? 'visible' : 'none';
    map.addLayer({
      id: `casing-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      layout: { 'line-join': 'round', 'line-cap': 'round', visibility: showRoutes },
      paint: { 'line-color': 'rgba(0,0,0,0.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 14, 5, 18, 9] },
    });
    map.addLayer({
      id: `routes-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      layout: { 'line-join': 'round', 'line-cap': 'round', visibility: showRoutes },
      paint: {
        'line-color': ['get', 'c'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 14, 3, 18, 6],
        'line-opacity': selectedOperator ? 0.35 : 0.95,
      },
    });
    map.addLayer({
      id: `hl-${p.code}`, type: 'line', source: `routes-${p.code}`, minzoom: DETAIL_ZOOM,
      filter: ['==', ['get', 'o'], selectedOperator ?? '\u0000'],
      layout: { 'line-join': 'round', 'line-cap': 'round', visibility: showRoutes },
      paint: { 'line-color': '#ffff00', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 14, 6, 18, 10] },
    });
    map.addLayer({
      id: `stops-${p.code}`, type: 'circle', source: `stops-${p.code}`, minzoom: STOP_ZOOM,
      layout: { visibility: showStops },
      paint: {
        'circle-color': TYPE_COLORS,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 15, 5, 18, 8],
        'circle-stroke-color': '#fff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 16, 1.5],
      },
    });
    map.addLayer({
      id: `stoplabels-${p.code}`, type: 'symbol', source: `stops-${p.code}`, minzoom: 15.5,
      layout: {
        visibility: showStops, 'text-field': ['get', 'n'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top',
        'text-font': ['Open Sans Semibold'], 'text-optional': true,
      },
      paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.5 },
    });
  } catch (e) {
    console.error(e);
  } finally {
    loading.delete(p.code); setStatus();
  }
}

function intersects(b, v) { return !(b[2] < v.getWest() || b[0] > v.getEast() || b[3] < v.getSouth() || b[1] > v.getNorth()); }
function loadVisible() {
  setStatus();
  if (map.getZoom() < DETAIL_ZOOM - 0.5) return;
  const v = map.getBounds();
  for (const p of prefectures) if (p.bbox && intersects(p.bbox, v)) loadPref(p);
}
map.on('moveend', loadVisible);

// ---------- 클릭 정보 ----------
const popup = new maplibregl.Popup({ maxWidth: '340px', closeOnClick: true });
function selectOperator(name) {
  selectedOperator = name;
  for (const code of loaded.keys()) {
    map.setFilter(`hl-${code}`, ['==', ['get', 'o'], name ?? '\u0000']);
    map.setPaintProperty(`routes-${code}`, 'line-opacity', name ? 0.35 : 0.95);
  }
}
function prefName(code) { return prefectures.find((p) => p.code === code)?.name ?? code; }
function countOperatorRoutes(name) {
  let n = 0; for (const v of loaded.values()) for (const f of v.routes.features) if (f.properties.o === name) n++;
  return n;
}

map.on('click', (e) => {
  const pad = isTouch ? 14 : 6;
  const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
  const stops = stopLayerIds().filter((id) => map.getLayer(id));
  const stop = stops.length && map.queryRenderedFeatures(box, { layers: stops })[0];
  if (stop) {
    const p = stop.properties;
    const routes = JSON.parse(p.r || '[]');
    const list = routes.length
      ? `<ul class="routes">${routes.map(([n, t]) => `<li><i style="background:${['', '#ff9800', '#2196f3', '#4caf50', '', '#9e9e9e'][t] || '#bdbdbd'}"></i>${esc(n)} <small>${esc(TYPE_NAMES[t] ?? '')}</small></li>`).join('')}</ul>`
      : '<p class="hint">계통 정보 없음</p>';
    popup.setLngLat(stop.geometry.coordinates).setHTML(
      `<div class="pop"><div class="kind">버스정류장 · ${esc(prefName(p.p))}</div><h3>${esc(p.n)}</h3>
       <div class="row"><b>사업자</b> ${esc(p.o)}</div>${p.m ? `<div class="row"><b>비고</b> ${esc(p.m)}</div>` : ''}
       <div class="row"><b>경유 계통</b> ${routes.length}개</div>${list}</div>`).addTo(map);
    return;
  }
  const rLayers = [...routeLayerIds().filter((id) => map.getLayer(id)), 'overview-line'];
  const route = map.queryRenderedFeatures(box, { layers: rLayers })[0];
  if (route) {
    const p = route.properties;
    const detail = route.layer.id !== 'overview-line';
    if (detail) selectOperator(p.o);
    popup.setLngLat(e.lngLat).setHTML(
      `<div class="pop"><div class="kind">버스노선${detail ? ` · ${esc(prefName(p.p))}` : ''}</div>
       <h3>${detail ? `<i class="sw" style="background:${p.c}"></i>${esc(p.o || '(사업자 미상)')}` : '전국 버스노선 개요'}</h3>
       ${p.r ? `<div class="row"><b>계통</b> ${esc(p.r)}</div>` : ''}${p.m ? `<div class="row"><b>비고</b> ${esc(p.m)}</div>` : ''}
       ${detail ? `<div class="row hint">불러온 지역 안에서 이 사업자 노선 ${countOperatorRoutes(p.o)}개 (노란색 강조)</div>` : '<div class="row hint">확대하면 상세 노선·정류장이 보입니다</div>'}</div>`).addTo(map);
    return;
  }
  selectOperator(null);
});
popup.on('close', () => { if (selectedOperator) selectOperator(null); });
for (const ev of ['mousemove']) {
  map.on(ev, (e) => {
    const ids = [...routeLayerIds(), ...stopLayerIds(), 'overview-line'].filter((id) => map.getLayer(id));
    const hit = map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ids }).length;
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
  });
}

// ---------- 패널 UI ----------
const bm = $('basemaps');
for (const [id, b] of Object.entries(BASEMAPS)) {
  bm.insertAdjacentHTML('beforeend', `<label class="check"><input type="radio" name="basemap" value="${id}" ${id === 'gsi' ? 'checked' : ''}/> ${b.label}</label>`);
}
bm.addEventListener('change', (e) => {
  for (const id of Object.keys(BASEMAPS)) map.setLayoutProperty(`base-${id}`, 'visibility', id === e.target.value ? 'visible' : 'none');
});
$('labels').addEventListener('change', (e) => map.setLayoutProperty('labels', 'visibility', e.target.checked ? 'visible' : 'none'));
$('show-routes').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  map.setLayoutProperty('overview-line', 'visibility', v);
  for (const c of loaded.keys()) for (const l of ['casing', 'routes', 'hl']) map.setLayoutProperty(`${l}-${c}`, 'visibility', v);
});
$('show-stops').addEventListener('change', (e) => {
  const v = e.target.checked ? 'visible' : 'none';
  for (const c of loaded.keys()) for (const l of ['stops', 'stoplabels']) map.setLayoutProperty(`${l}-${c}`, 'visibility', v);
});
$('pref').addEventListener('change', (e) => {
  const p = prefectures.find((x) => x.code === e.target.value);
  if (p && isMobile) document.body.classList.add('collapsed');
  if (p) map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], { padding: 40, maxZoom: 11 });
});
const isMobile = window.matchMedia('(max-width: 700px)').matches;
if (isMobile) document.body.classList.add('collapsed');
document.querySelector('#panel header').addEventListener('click', () => document.body.classList.toggle('collapsed'));
$('search').addEventListener('focus', () => document.body.classList.remove('collapsed'));

// 검색: 불러온 도도부현의 정류장명·사업자명 (부분 일치)
let searchTimer;
$('search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(e.target.value.trim()), 200);
});
function runSearch(q) {
  const ul = $('results');
  ul.innerHTML = '';
  if (q.length < 2) return;
  const out = [];
  const ops = new Map();
  for (const v of loaded.values()) {
    for (const f of v.stops.features) {
      if (out.length < 30 && f.properties.n.includes(q)) out.push({ kind: '정류장', label: f.properties.n, sub: f.properties.o, at: f.geometry.coordinates });
    }
    for (const f of v.routes.features) if (f.properties.o.includes(q) && !ops.has(f.properties.o)) ops.set(f.properties.o, f);
  }
  for (const [o, f] of [...ops].slice(0, 15)) {
    const c = f.geometry.type === 'LineString' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
    out.unshift({ kind: '사업자', label: o, sub: prefName(f.properties.p), at: c, operator: o });
  }
  if (!out.length) {
    ul.innerHTML = `<li class="hint">${loaded.size ? '불러온 지역에 결과가 없습니다.' : ''} 지도를 확대하거나 도도부현을 선택하면 그 지역 데이터에서 검색합니다.</li>`;
    return;
  }
  for (const r of out) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="tag">${r.kind}</span> ${esc(r.label)} <small>${esc(r.sub)}</small>`;
    li.addEventListener('click', () => {
      if (isMobile) { document.body.classList.add('collapsed'); $('search').blur(); }
      map.flyTo({ center: r.at, zoom: r.operator ? Math.max(map.getZoom(), 12) : 16 });
      if (r.operator) selectOperator(r.operator);
    });
    ul.appendChild(li);
  }
}

// ---------- 시작 ----------
// 'load'는 배경 타일까지 다 받아야 발생하므로, 스타일만 준비되면 바로 버스 데이터를 불러옴
let started = false;
async function start() {
  if (started) return;
  started = true;
  try {
    const idx = await getJSON(`${DATA}/index.json`);
    prefectures = idx.prefectures;
  } catch {
    $('nodata').hidden = false;
    setStatus();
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
