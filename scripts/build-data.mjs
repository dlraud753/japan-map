// data/raw/ 의 국토수치정보 zip(N07-22_XX_SHP.zip, P11-22_XX_SHP.zip)을 읽어
// 웹앱용 경량 GeoJSON(public/data/)으로 변환합니다.
//   public/data/index.json          도도부현 목록·범위(bbox)
//   public/data/overview.json       전국 개요용 단순화 노선 (줌 아웃 시)
//   public/data/routes/XX.json      도도부현별 상세 노선
//   public/data/stops/XX.json       도도부현별 정류장
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import * as shapefile from 'shapefile';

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
async function readZipFeatures(zipPath) {
  const files = unzipSync(new Uint8Array(await readFile(zipPath)));
  const names = Object.keys(files);
  const gj = names.filter((n) => /\.geojson$/i.test(n));
  if (gj.length) {
    // UTF-8 판이 여러 개 있으면 첫 번째 사용
    const json = JSON.parse(strFromU8(files[gj.sort((a, b) => /utf/i.test(b) - /utf/i.test(a))[0]]));
    return json.features;
  }
  const shp = names.find((n) => /\.shp$/i.test(n));
  if (!shp) throw new Error(`${path.basename(zipPath)}: .geojson/.shp 파일이 없습니다`);
  const base = shp.slice(0, -4);
  const dbf = names.find((n) => n.toLowerCase() === `${base.toLowerCase()}.dbf`);
  const cpg = names.find((n) => n.toLowerCase() === `${base.toLowerCase()}.cpg`);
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
  if (p.N07_003 !== undefined) return { o: String(p.N07_002 ?? ''), t: Number(p.N07_001) || 0, r: String(p.N07_003 ?? '') };
  return { o: String(p.N07_001 ?? ''), m: p.N07_002 ? String(p.N07_002) : undefined };
}
function stopProps(p) {
  const routes = [];
  for (let i = 1; i <= 35; i++) {
    const k = String(i).padStart(2, '0');
    const name = p[`P11_003_${k}`];
    if (name === undefined || name === null || name === '') continue;
    routes.push([String(name), Number(p[`P11_004_${k}`]) || 0]);
  }
  const types = [...new Set(routes.map((r) => r[1]))];
  return {
    n: String(p.P11_001 ?? ''),
    o: String(p.P11_002 ?? ''),
    t: types.length === 1 ? types[0] : (types.length ? 9 : 0), // 9 = 혼합
    r: JSON.stringify(routes),
    ...(p.P11_005 ? { m: String(p.P11_005) } : {}),
  };
}

// ---------- 메인 ----------
const zipFiles = (await readdir(RAW).catch(() => [])).filter((f) => /\.zip$/i.test(f));
const byPref = new Map();
for (const f of zipFiles) {
  const m = f.match(/^(N07|P11)-\d+_(\d{2})_/i);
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

await mkdir(path.join(OUT, 'routes'), { recursive: true });
await mkdir(path.join(OUT, 'stops'), { recursive: true });

const index = [];
const overview = [];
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
      for (const l of lines(g)) for (const c of l) extendBbox(bbox, c);
      const og = lineGeom(f.geometry, 0.0015, 3);
      if (og) overview.push({ type: 'Feature', properties: { o: props.o }, geometry: og });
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
    entry.stops = feats.length; entry.stopBytes = s.length;
  }
  if (bbox[0] === Infinity) continue;
  entry.bbox = bbox.map((v) => round(v, 4));
  index.push(entry);
  console.log(`✓ ${code} ${entry.name}: 노선 ${entry.routes}개 (${kb(entry.routeBytes || 0)}), 정류장 ${entry.stops}개 (${kb(entry.stopBytes || 0)})`);
}

const ov = JSON.stringify({ type: 'FeatureCollection', features: overview });
await writeFile(path.join(OUT, 'overview.json'), ov);
await writeFile(path.join(OUT, 'index.json'), JSON.stringify({ generated: new Date().toISOString(), prefectures: index }, null, 1));
console.log(`\n전국 개요 노선: ${overview.length}개 (${kb(ov.length)})`);
console.log(`완료 → ${OUT}`);
