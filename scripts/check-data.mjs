// 변환 결과 점검: 한국어 발음 예시와 '노선 하나만 보기' 경로 추정 결과(조각 수)를 출력 (빌드 로그 확인용)
import { readFile } from 'node:fs/promises';
import { estimateRoute } from '../src/route-estimate.js';
import { splitRoutes } from '../src/route-names.js';
const load = async (p) => JSON.parse(await readFile(new URL(`../public/data/${p}`, import.meta.url)));
function pieces(feats) {
  const parent = new Map(), find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const k = (c) => `${c[0].toFixed(5)},${c[1].toFixed(5)}`;
  for (const f of feats) for (const l of (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates)) {
    const a = k(l[0]), b = k(l[l.length - 1]);
    for (const x of [a, b]) if (!parent.has(x)) parent.set(x, x);
    parent.set(find(a), find(b));
  }
  return new Set([...parent.keys()].map(find)).size;
}
for (const code of ['13', '27', '01', '42']) {
  let stops, routes;
  try { stops = (await load(`stops/${code}.json`)).features; routes = (await load(`routes/${code}.json`)).features; } catch { continue; }
  console.log(`\n== ${code} ==`);
  for (const f of stops.filter((_, i) => i % 1500 === 0).slice(0, 4)) console.log(`  ${f.properties.n} → ${f.properties.nk}`);
  const named = code === '42' ? stops.filter((f) => /三和線|ニッキー/.test(f.properties.r)).slice(0, 1) : [];
  for (const f of [...named, ...stops.filter((_, i) => i % 1000 === 7).slice(0, 8)]) {
    const rr = splitRoutes(JSON.parse(f.properties.r));
    const [name] = rr.find((r) => /三和線/.test(r[0])) || rr[0] || [];
    if (!name) continue;
    const op = f.properties.o;
    const rs = stops.filter((s) => s.properties.o === op && splitRoutes(JSON.parse(s.properties.r)).some((r) => r[0] === name));
    const cand = routes.filter((r) => r.properties.o === op);
    const t = Date.now();
    const sel = estimateRoute(rs, cand);
    console.log(`  ${name} (${op}): 정류장 ${rs.length}, 구간 ${sel.length}/${cand.length}, 조각 ${pieces(sel)}개, ${Date.now() - t}ms`);
  }
}
try { const r = await load('rail.json'); const s = await load('stations.json'); console.log(`\n철도 ${r.features.length}, 역 ${s.features.length}`, s.features.slice(0, 5).map((f) => `${f.properties.n}→${f.properties.nk}`).join(', ')); } catch (e) { console.log('철도 없음', e.message); }
