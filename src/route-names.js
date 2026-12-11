// 국토수치정보 정류장 데이터의 계통명은 "国22・23,国26", "池20/20-2", "西能勢線（73、74系統）"처럼
// 여러 계통이 한 칸에 묶여 있는 경우가 있어 계통별로 나눕니다.
const SEP = /[,、，\/・･;；]+/;
const HARD = /[,、，;；]+/;      // 쉼표: 항상 다른 계통
const SOFT = /[\/・･]+/;        // 가운뎃점·슬래시: "国22・23"처럼 번호일 때만 나눔
const CODE = /^\D{0,4}\d+[A-Za-z0-9\-]*$/;
export function splitRouteName(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const paren = s.match(/^(.*?)[（(]([^）)]*)[）)](.*)$/);
  if (paren && SEP.test(paren[2]) && /\d/.test(paren[2])) {
    const base = paren[1].trim();
    return [...new Set(paren[2].split(SEP).map((t) => t.replace(/系統$/, '').trim()).filter(Boolean).map((t) => (base ? `${base} ${t}` : t)))];
  }
  if (!SEP.test(s)) return [s];
  const parts = [];
  for (const h of s.split(HARD)) {
    const soft = h.split(SOFT).map((x) => x.trim()).filter(Boolean);
    if (soft.length > 1 && soft.every((x) => CODE.test(x))) parts.push(...soft); else parts.push(h);
  }
  const out = [];
  let prefix = '';
  for (let t of parts) {
    t = t.trim();
    if (!t) continue;
    if (/^\d/.test(t) && prefix) t = prefix + t;
    const m = t.match(/^(\D+?)\d/);
    if (m) prefix = m[1];
    out.push(t);
  }
  return [...new Set(out)];
}
// [이름, 구분, 한국어] 목록을 계통별로 나눔 (한국어도 같은 개수로 나뉘면 짝지음)
export function splitRoutes(routes) {
  const out = [], seen = new Set();
  for (const [name, type, ko] of routes) {
    const ja = splitRouteName(name);
    const kr = ko ? splitRouteName(ko) : [];
    ja.forEach((n, i) => {
      if (seen.has(n)) return;
      seen.add(n);
      out.push([n, type, ja.length === 1 ? ko : kr.length === ja.length ? kr[i] : '']);
    });
  }
  return out;
}
