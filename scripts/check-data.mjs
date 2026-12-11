// 변환 결과 점검: 한국어 발음 예시와 '노선 하나만 보기' 경로 추정 결과를 출력 (빌드 로그 확인용)
import { readFile } from 'node:fs/promises';
const load = async (p) => JSON.parse(await readFile(new URL(`../public/data/${p}`, import.meta.url)));
for (const code of ['13', '27']) {
  const stops = (await load(`stops/${code}.json`)).features;
  const routes = (await load(`routes/${code}.json`)).features;
  console.log(`\n== ${code} 예시 ==`);
  for (const f of stops.filter((_, i) => i % 1500 === 0).slice(0, 8)) console.log(`  ${f.properties.n} → ${f.properties.nk} | ${f.properties.o} → ${f.properties.ok}`);
  for (const f of stops.filter((_, i) => i % 2500 === 7).slice(0, 4)) {
    const [name] = JSON.parse(f.properties.r)[0] || [];
    if (!name) continue;
    const op = f.properties.o;
    const rs = stops.filter((s) => s.properties.o === op && JSON.parse(s.properties.r).some((r) => r[0] === name));
    const lat0 = rs[0].geometry.coordinates[1] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
    const P = rs.map((s) => [s.geometry.coordinates[0] * kx, s.geometry.coordinates[1] * ky]);
    const nn = P.map((a) => Math.min(...P.filter((b) => b !== a).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])).filter((d) => d > 0))).filter(Number.isFinite).sort((a, b) => a - b);
    const D = Math.min(1200, Math.max(250, (nn[Math.floor(nn.length / 2)] || 400) * 0.7));
    const near = (x, y, r) => P.some((p) => Math.hypot(p[0] - x, p[1] - y) <= r);
    let n = 0, opSeg = 0;
    for (const r of routes) {
      if (r.properties.o !== op) continue;
      opSeg++;
      const ls = r.geometry.type === 'LineString' ? [r.geometry.coordinates] : r.geometry.coordinates;
      let t = 0, ok = 0, close = false;
      for (const l of ls) for (const c of l) { t++; const x = c[0] * kx, y = c[1] * ky; if (near(x, y, D)) { ok++; if (near(x, y, D * 0.4)) close = true; } }
      if (t && close && ok / t >= 0.9) n++;
    }
    console.log(`  노선 ${name} (${op}): 정류장 ${rs.length}, 허용거리 ${D.toFixed(0)}m, 회사 구간 ${opSeg} 중 선택 ${n}`);
  }
}
