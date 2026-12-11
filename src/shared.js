// 앱과 데이터 변환 스크립트가 함께 쓰는 함수
export const parseRoutes = (r) => { try { return typeof r === 'string' ? JSON.parse(r) : (r || []); } catch { return []; } };

export function colorFor(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x45d9f3b) >>> 0; h = (h ^ (h >>> 16)) >>> 0;
  return `hsl(${h % 360}, 85%, ${42 + (h >>> 24) % 12}%)`;
}

// 같은 이름의 정류장이 약 70m 안에 여러 개(방향별·회사별)면 점 하나로 합침
export function mergeStops(fc) {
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

