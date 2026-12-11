// data/raw/ 의 국토수치정보 zip(N07-22_XX_SHP.zip, P11-22_XX_SHP.zip)을 읽어
// 웹앱용 경량 GeoJSON(public/data/)으로 변환합니다.
//   public/data/index.json          도도부현 목록·범위(bbox)
//   public/data/bus.pmtiles         지도 표시용 타일 (노선·정류장·철도·전국 개요)
//   public/data/routes/XX.json      도도부현별 상세 노선
//   public/data/stops/XX.json       도도부현별 정류장
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import * as shapefile from 'shapefile';
import { initReading, toKorean } from './ko-reading.mjs';
import { colorFor, mergeStops } from '../src/shared.js';
import { spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
const OUT = path.join(ROOT, 'public', 'data');

export const PREF_NAMES = ['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県','茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県','新潟県','富山県','石川県','福井県','山梨県','長野県','岐阜県','静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県','奈良県','和歌山県','鳥取県','島根県','岡山県','広島県','山口県','徳島県','香川県','愛媛県','高知県','福岡県','佐賀県','長崎県','熊本県','大分県','宮崎県','鹿児島県','沖縄県'];

// ---------- 기하 유틸 ----------
function sqSegDist(p, a, b) {
  let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y;
  if (dx || dy) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = b[0]; y = b[1]; } else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = p[0] - x; dy = p[1] - y;
  return dx * dx + dy * dy;
}
function simplify(pts, tol) {
  if (pts.length <= 2) return pts;
  const sq = tol * tol, keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [f, l] = stack.pop();
    let max = 0, idx = -1;
    for (let i = f + 1; i < l; i++) { const d = sqSegDist(pts[i], pts[f], pts[l]); if (d > max) { max = d; idx = i; } }
    if (max > sq) { keep[idx] = 1; stack.push([f, idx], [idx, l]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const round = (v, d) => { const m = 10 ** d; return Math.round(v * m) / m; };
function cleanLine(coords, tol, digits) {
  const out = [];
  for (const c of simplify(coords, tol)) {
    const p = [round(c[0], digits), round(c[1], digits)];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out.length >= 2 ? out : null;
}
function lines(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}
function lineGeom(geom, tol, digits) {
  const ls = lines(geom).map((l) => cleanLine(l, tol, digits)).filter(Boolean);
  if (!ls.length) return null;
  return ls.length === 1 ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls };
}
function extendBbox(b, c) { if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1]; }

// ---------- zip 읽기 (GeoJSON 우선, 없으면 Shapefile) ----------
async function readZipFeatures(zipPath, match = /./) {
  const files = unzipSync(new Uint8Array(await readFile(zipPath)));
  const names = Object.keys(files).filter((n) => match.test(n.split('/').pop()));
  const gj = names.filter((n) => /\.geojson$/i.test(n));
  if (gj.length) {
    // UTF-8 판이 여러 개 있으면 첫 번째 사용
    const json = JSON.parse(strFromU8(files[gj.sort((a, b) => /utf/i.test(b) - /utf/i.test(a))[0]]));
    return json.features;
  }
  const shp = names.find((n) => /\.shp$/i.test(n));
  const all = Object.keys(files);
  if (!shp) throw new Error(`${path.basename(zipPath)}: .geojson/.shp 파일이 없습니다`);
  const base = shp.slice(0, -4);
  const dbf = all.find((n) => n.toLowerCase() === `${base.toLowerCase()}.dbf`);
  const cpg = all.find((n) => n.toLowerCase() === `${base.toLowerCase()}.cpg`);
  const enc = cpg ? strFromU8(files[cpg]).trim().toLowerCase() : 'shift_jis';
  const encoding = /utf/.test(enc) ? 'utf-8' : 'shift_jis';
  const src = await shapefile.open(files[shp].buffer, dbf ? files[dbf].buffer : undefined, { encoding });
  const feats = [];
  for (let r = await src.read(); !r.done; r = await src.read()) feats.push(r.value);
  return feats;
}

// ---------- 속성 매핑 ----------
function routeProps(p) {
  // N07-22: N07_001 事業者名, N07_002 備考 / N07-11: N07_001 バス区分, N07_002 事業者名, N07_003 バス系統
  const r = p.N07_003 !== undefined
    ? { o: String(p.N07_002 ?? ''), t: Number(p.N07_001) || 0, r: String(p.N07_003 ?? '') }
    : { o: String(p.N07_001 ?? ''), ...(p.N07_002 ? { m: String(p.N07_002) } : {}) };
  r.ok = toKorean(r.o);
  return r;
}
function stopProps(p) {
  const routes = [];
  for (let i = 1; i <= 35; i++) {
    const k = String(i).padStart(2, '0');
    const name = p[`P11_003_${k}`];
    if (name === undefined || name === null || name === '') continue;
    routes.push([String(name), Number(p[`P11_004_${k}`]) || 0, toKorean(String(name))]);
  }
  const types = [...new Set(routes.map((r) => r[1]))];
  return {
    n: String(p.P11_001 ?? ''),
    nk: toKorean(String(p.P11_001 ?? '')),
    o: String(p.P11_002 ?? ''),
    ok: toKorean(String(p.P11_002 ?? '')),
    t: types.length === 1 ? types[0] : (types.length ? 9 : 0), // 9 = 혼합
    r: JSON.stringify(routes),
    ...(p.P11_005 ? { m: String(p.P11_005) } : {}),
  };
}

// ---------- 메인 ----------
const zipFiles = (await readdir(RAW).catch(() => [])).filter((f) => /\.zip$/i.test(f));
const railZip = zipFiles.filter((f) => /^N02-\d+/i.test(f)).sort().pop();
const byPref = new Map();
for (const f of zipFiles) {
  const m = f.match(/^(N07|P11)-\d+_(\d{2})_/i);
  if (/^N02-/i.test(f)) continue;
  if (!m) { console.warn(`건너뜀(도도부현별 파일 아님): ${f}`); continue; }
  const code = m[2];
  if (+code < 1 || +code > 47) { console.warn(`건너뜀(지역 블록/전국 파일): ${f}`); continue; }
  if (!byPref.has(code)) byPref.set(code, {});
  byPref.get(code)[m[1].toUpperCase()] = path.join(RAW, f);
}
if (!byPref.size) {
  console.error(`data/raw/ 에 N07-22_XX_SHP.zip / P11-22_XX_SHP.zip 파일이 없습니다. 먼저 \`npm run fetch-data\` 를 실행하세요.`);
  process.exit(1);
}

console.log('한국어 발음 사전 불러오는 중…');
await initReading();
await mkdir(path.join(OUT, 'routes'), { recursive: true });
await mkdir(path.join(OUT, 'stops'), { recursive: true });

const index = [];

// ---------- 지도 타일(PMTiles) 원본: 한 줄에 피처 하나(GeoJSONSeq) ----------
const TSRC = path.join(ROOT, 'data', 'tiles-src');
await mkdir(TSRC, { recursive: true });
const seq = (name) => {
  const ws = createWriteStream(path.join(TSRC, `${name}.geojsonseq`));
  return { write: (f) => ws.write(JSON.stringify(f) + '\n'), end: () => new Promise((r) => ws.end(r)), file: path.join(TSRC, `${name}.geojsonseq`) };
};
const T = { routes: seq('routes'), stops: seq('stops'), overview: seq('overview'), rail: seq('rail'), stations: seq('stations') };

// 전국 개요: 노선을 약 1km 격자에 맞춰 겹치는 구간을 하나로 합침 (사업자 구분 없이)
const GRID = 0.01;
const edges = new Set();
const key = (x, y) => `${x},${y}`;
function addOverviewEdges(geom) {
  for (const l of lines(geom)) {
    let prev = null;
    for (const c of l) {
      const x = Math.round(c[0] / GRID), y = Math.round(c[1] / GRID);
      if (prev && (prev[0] !== x || prev[1] !== y)) {
        const a = key(prev[0], prev[1]), b = key(x, y);
        edges.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
      prev = [x, y];
    }
  }
}
function buildOverview() {
  const adj = new Map();
  for (const e of edges) {
    const [a, b] = e.split('|');
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b); adj.get(b).add(a);
  }
  const used = new Set();
  const ek = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const toC = (k) => k.split(',').map((v) => round(+v * GRID, 2));
  const out = [];
  const walk = (start, next) => {
    const pts = [start, next];
    used.add(ek(start, next));
    let prev = start, cur = next;
    while (adj.get(cur).size === 2) {
      const n = [...adj.get(cur)].find((v) => v !== prev);
      if (used.has(ek(cur, n))) break;
      used.add(ek(cur, n)); pts.push(n); prev = cur; cur = n;
    }
    return pts;
  };
  // 분기점/끝점에서 시작, 남은 순환 구간은 아무 데서나
  for (const pass of [0, 1]) {
    for (const [k, ns] of adj) {
      if (pass === 0 && ns.size === 2) continue;
      for (const n of ns) if (!used.has(ek(k, n))) out.push(walk(k, n).map(toC));
    }
  }
  // 선 여러 개를 MultiLineString 몇 개로 묶어 용량 절약
  const feats = [];
  for (let i = 0; i < out.length; i += 2000) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: out.slice(i, i + 2000) } });
  return { feats, lines: out.length };
}
const kb = (s) => `${(s / 1024).toFixed(0)} KB`;
for (const code of [...byPref.keys()].sort()) {
  const src = byPref.get(code);
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const entry = { code, name: PREF_NAMES[+code - 1], routes: 0, stops: 0 };

  if (src.N07) {
    const feats = [];
    for (const f of await readZipFeatures(src.N07)) {
      const g = lineGeom(f.geometry, 0.00001, 5);
      if (!g) continue;
      const props = routeProps(f.properties || {});
      props.p = code;
      feats.push({ type: 'Feature', properties: props, geometry: g });
      T.routes.write({ type: 'Feature', tippecanoe: { minzoom: 9 }, properties: { o: props.o, ok: props.ok, c: colorFor(props.o || ''), p: code, ...(props.m ? { m: props.m } : {}) }, geometry: g });
      for (const l of lines(g)) for (const c of l) extendBbox(bbox, c);
      addOverviewEdges(f.geometry);
    }
    const s = JSON.stringify({ type: 'FeatureCollection', features: feats });
    await writeFile(path.join(OUT, 'routes', `${code}.json`), s);
    entry.routes = feats.length; entry.routeBytes = s.length;
  }
  if (src.P11) {
    const feats = [];
    for (const f of await readZipFeatures(src.P11)) {
      if (!f.geometry || f.geometry.type !== 'Point') continue;
      const c = [round(f.geometry.coordinates[0], 6), round(f.geometry.coordinates[1], 6)];
      extendBbox(bbox, c);
      const props = stopProps(f.properties || {});
      props.p = code;
      feats.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } });
    }
    const s = JSON.stringify({ type: 'FeatureCollection', features: feats });
    await writeFile(path.join(OUT, 'stops', `${code}.json`), s);
    for (const f of mergeStops({ features: feats }).features) {
      f.geometry.coordinates = f.geometry.coordinates.map((v) => round(v, 6));
      T.stops.write({ ...f, tippecanoe: { minzoom: 11 } });
    }
    entry.stops = feats.length; entry.stopBytes = s.length;
  }
  if (bbox[0] === Infinity) continue;
  entry.bbox = bbox.map((v) => round(v, 4));
  index.push(entry);
  console.log(`✓ ${code} ${entry.name}: 노선 ${entry.routes}개 (${kb(entry.routeBytes || 0)}), 정류장 ${entry.stops}개 (${kb(entry.stopBytes || 0)})`);
}

// ---------- 철도 (N02) ----------
if (railZip) {
  const RAIL_KIND = { 1: 'shinkansen', 2: 'jr', 3: 'public', 4: 'private', 5: 'third' };
  const lines = [];
  for (const f of await readZipFeatures(path.join(RAW, railZip), /RailroadSection/i)) {
    const g = lineGeom(f.geometry, 0.00002, 5);
    if (!g) continue;
    const p = f.properties || {};
    const rf = { type: 'Feature', properties: { k: RAIL_KIND[p.N02_002] || 'other', l: String(p.N02_003 ?? ''), lk: toKorean(String(p.N02_003 ?? '')), o: String(p.N02_004 ?? ''), ok: toKorean(String(p.N02_004 ?? '')) }, geometry: g };
    lines.push(rf);
    T.rail.write({ ...rf, tippecanoe: { minzoom: 4 } });
  }
  const stations = new Map();
  for (const f of await readZipFeatures(path.join(RAW, railZip), /Station/i)) {
    const p = f.properties || {};
    let c;
    if (f.geometry?.type === 'Point') c = f.geometry.coordinates.map((v) => round(v, 5));
    else {
      // 역은 선(승강장)으로 들어 있으므로 중간점을 대표점으로, 같은 그룹(환승역)은 하나로
      const ls = lineGeom(f.geometry, 0, 5);
      if (!ls) continue;
      const coords = ls.type === 'LineString' ? ls.coordinates : ls.coordinates.flat();
      c = coords[Math.floor(coords.length / 2)];
    }
    const key = String(p.N02_005g ?? p.N02_005c ?? `${p.N02_005}${c}`);
    const name = String(p.N02_005 ?? '');
    const line = `${p.N02_004 ?? ''} ${p.N02_003 ?? ''}`.trim();
    if (stations.has(key)) { const s = stations.get(key); if (!s.properties.lines.includes(line)) s.properties.lines.push(line); continue; }
    stations.set(key, { type: 'Feature', properties: { n: name, nk: toKorean(name), k: RAIL_KIND[p.N02_002] || 'other', lines: [line] }, geometry: { type: 'Point', coordinates: c } });
  }
  const st = [...stations.values()].map((f) => ({ ...f, properties: { ...f.properties, lines: JSON.stringify(f.properties.lines) } }));
  for (const f of st) T.stations.write({ ...f, tippecanoe: { minzoom: 9 } });
  console.log(`✓ 철도: 노선 구간 ${lines.length}개, 역 ${st.length}개 ← ${railZip}`);
}

const { feats: overview, lines: ovLines } = buildOverview();
const ov = JSON.stringify({ type: 'FeatureCollection', features: overview });
for (const f of overview) for (const part of f.geometry.coordinates) T.overview.write({ type: 'Feature', tippecanoe: { maxzoom: 8 }, properties: {}, geometry: { type: 'LineString', coordinates: part } });
await Promise.all(Object.values(T).map((t) => t.end()));

// tippecanoe로 PMTiles 생성 (보이는 부분만 받도록)
const pm = path.join(OUT, 'bus.pmtiles');
const args = ['-o', pm, '--force', '-Z4', '-z14', '--no-feature-limit', '--no-tile-size-limit',
  '--simplification=4', '--buffer=8', '-r1', '--quiet',
  ...Object.entries(T).map(([name, t]) => ['-L', `${name}:${t.file}`]).flat()];
const tp = spawnSync('tippecanoe', args, { stdio: 'inherit' });
if (tp.error || tp.status !== 0) { console.error('tippecanoe 실패 (설치 필요: apt-get install tippecanoe)'); process.exit(1); }
const { size } = await import('node:fs').then((fs) => fs.statSync(pm));
console.log(`✓ 지도 타일 bus.pmtiles: ${(size / 1e6).toFixed(1)} MB`);
await writeFile(path.join(OUT, 'index.json'), JSON.stringify({ generated: new Date().toISOString(), prefectures: index }, null, 1));
console.log(`\n전국 개요 노선: 선 ${ovLines}개, 구간 ${edges.size}개 (${kb(ov.length)})`);
console.log(`완료 → ${OUT}`);
