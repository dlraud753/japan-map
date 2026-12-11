// 정류장 목록과 같은 회사 노선 구간들로 한 노선의 경로를 추정
export function estimateRoute(stops, cand) {
  if (stops.length < 2) return [];
  const lat0 = stops[0].geometry.coordinates[1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat0), ky = 110540;
  const P = stops.map((f) => [f.geometry.coordinates[0] * kx, f.geometry.coordinates[1] * ky]);
  // 정류장 간 대표 간격 → 허용 거리
  const sample = P.length > 400 ? P.filter((_, i) => i % Math.ceil(P.length / 400) === 0) : P;
  const nn = sample.map((a) => { let m = Infinity; for (const b of P) { if (a === b) continue; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d > 0 && d < m) m = d; } return m; }).filter(Number.isFinite).sort((a, b) => a - b);
  const med = nn.length ? nn[Math.floor(nn.length / 2)] : 400;
  const D = Math.min(2500, Math.max(250, med * 0.7));
  // 격자 색인
  const cell = D, grid = new Map();
  for (const p of P) { const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`; (grid.get(k) || grid.set(k, []).get(k)).push(p); }
  const near = (x, y, r) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get(`${cx + i},${cy + j}`) || []) if (Math.hypot(p[0] - x, p[1] - y) <= r) return true;
    return false;
  };
  // 1) 정류장 근처를 따라가는 구간 선택
  const lineList = (f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates);
  const picked = new Set();
  for (const f of cand) {
    let total = 0, ok = 0, close = false;
    for (const l of lineList(f)) for (const c of l) {
      const x = c[0] * kx, y = c[1] * ky;
      total++;
      if (near(x, y, D)) { ok++; if (!close && near(x, y, D * 0.4)) close = true; }
    }
    if (total && close && ok / total >= 0.85) picked.add(f);
  }
  // 2) 끊긴 곳 잇기: 같은 회사 노선망에서 조각 끝점끼리 최단 경로로 연결
  const nk = (c) => `${c[0].toFixed(5)},${c[1].toFixed(5)}`;
  const adj = new Map();
  const edges = [];
  for (const f of cand) for (const l of lineList(f)) {
    if (l.length < 2) continue;
    let len = 0;
    for (let i = 1; i < l.length; i++) len += Math.hypot((l[i][0] - l[i - 1][0]) * kx, (l[i][1] - l[i - 1][1]) * ky);
    const a = nk(l[0]), b = nk(l[l.length - 1]);
    const e = { f, a, b, len };
    edges.push(e);
    (adj.get(a) || adj.set(a, []).get(a)).push(e);
    (adj.get(b) || adj.set(b, []).get(b)).push(e);
  }
  const selEdges = edges.filter((e) => picked.has(e.f));
  // 조각(연결 요소) 번호 매기기
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k); parent.set(find(a), find(b)); };
  for (const e of selEdges) union(e.a, e.b);
  const deg = new Map();
  for (const e of selEdges) { deg.set(e.a, (deg.get(e.a) || 0) + 1); deg.set(e.b, (deg.get(e.b) || 0) + 1); }
  const ends = [...deg].filter(([, d]) => d === 1).map(([k]) => k);
  // 선택된 구간이 전혀 닿지 않는 정류장: 가장 가까운 노선망 지점에서 출발해 연결
  const nodes = [...adj.keys()].map((k) => { const [x, y] = k.split(',').map(Number); return [k, x * kx, y * ky]; });
  const selPts = [];
  for (const e of selEdges) for (const l of lineList(e.f)) for (const c of l) selPts.push([c[0] * kx, c[1] * ky]);
  for (const p of P) {
    let covered = false;
    for (const q of selPts) if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= Math.max(150, D * 0.4)) { covered = true; break; }
    if (covered) continue;
    let best = null, bd = Math.max(300, D);
    for (const [k, x, y] of nodes) { const d = Math.hypot(x - p[0], y - p[1]); if (d < bd) { bd = d; best = k; } }
    if (best && !parent.has(best)) { parent.set(best, best); ends.push(best); }
  }
  const maxDist = Math.max(3000, D * 5);
  for (const start of ends) {
    if (!parent.has(start)) continue;
    const comp = find(start);
    // 다익스트라 (작은 그래프라 단순 구현)
    const dist = new Map([[start, 0]]), prev = new Map(), done = new Set();
    const queue = [start];
    let goal = null;
    while (queue.length) {
      queue.sort((x, y) => dist.get(x) - dist.get(y));
      const u = queue.shift();
      if (done.has(u)) continue;
      done.add(u);
      if (u !== start && parent.has(u) && find(u) !== comp) { goal = u; break; }
      const du = dist.get(u);
      if (du > maxDist) break;
      for (const e of adj.get(u) || []) {
        const v = e.a === u ? e.b : e.a;
        const nd = du + e.len;
        if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, e); queue.push(v); }
      }
    }
    if (!goal) continue;
    for (let v = goal; v !== start;) { const e = prev.get(v); picked.add(e.f); union(e.a, e.b); v = e.a === v ? e.b : e.a; }
    union(start, goal);
  }
  // 3) 삐죽한 가지 정리: 끝점이 정류장 근처가 아닌 막다른 구간을 반복해서 제거
  const tip = Math.min(D * 0.5, 120);
  for (let iter = 0; iter < 200; iter++) {
    const live = edges.filter((e) => picked.has(e.f));
    const d = new Map();
    for (const e of live) { d.set(e.a, (d.get(e.a) || 0) + 1); d.set(e.b, (d.get(e.b) || 0) + 1); }
    let removed = 0;
    for (const e of live) {
      for (const end of [e.a, e.b]) {
        if (d.get(end) !== 1) continue;
        const [x, y] = end.split(',').map(Number);
        if (near(x * kx, y * ky, tip)) continue;
        picked.delete(e.f); removed++; break;
      }
    }
    if (!removed) break;
  }
  return [...picked];
}
