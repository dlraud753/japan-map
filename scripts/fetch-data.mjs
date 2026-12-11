// 국토수치정보(国土数値情報) 버스루트(N07-22)·버스정류장(P11-22) 데이터를 도도부현별로 내려받습니다.
// 사용법: node scripts/fetch-data.mjs [도도부현코드...]   예) node scripts/fetch-data.mjs 13 14
// 코드를 생략하면 47개 도도부현 전체(약 180MB)를 받습니다. 이미 받은 파일은 건너뜁니다.
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
const BASE = process.env.KSJ_BASE || 'https://nlftp.mlit.go.jp/ksj/gml/data';

const DATASETS = [
  { id: 'N07', ver: 'N07-22', label: '버스루트' },
  { id: 'P11', ver: 'P11-22', label: '버스정류장' },
];

const args = process.argv.slice(2);
const prefs = args.length
  ? args.map((a) => a.padStart(2, '0'))
  : Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, '0'));

const exists = async (p) => { try { return (await stat(p)).size > 0; } catch { return false; } };

async function download(url, dest) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'japan-bus-map-data-fetcher' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.subarray(0, 2).toString() !== 'PK') throw new Error('zip 파일이 아닙니다');
      await writeFile(dest, buf);
      return buf.length;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

await mkdir(RAW, { recursive: true });
const jobs = [];
for (const ds of DATASETS) for (const p of prefs) {
  const name = `${ds.ver}_${p}_SHP.zip`;
  jobs.push({ ds, name, url: `${BASE}/${ds.id}/${ds.ver}/${name}`, dest: path.join(RAW, name) });
}

// 철도(N02): 전국 1개 파일. 최신 연도부터 시도
async function fetchRail() {
  for (const v of ['N02-25', 'N02-24', 'N02-23']) {
    const name = `${v}_GML.zip`, dest = path.join(RAW, name);
    if (await exists(dest)) return;
    try { const size = await download(`${BASE}/N02/${v}/${name}`, dest); console.log(`✓ ${name} (${(size / 1e6).toFixed(1)} MB)`); return; }
    catch (e) { console.warn(`… ${name}: ${e.message}`); }
  }
  console.warn('✗ 철도 데이터(N02)를 받지 못했습니다');
}
await fetchRail();

let done = 0, failed = [];
async function worker() {
  while (jobs.length) {
    const j = jobs.shift();
    if (await exists(j.dest)) { done++; continue; }
    try {
      const size = await download(j.url, j.dest);
      done++;
      console.log(`✓ ${j.name} (${(size / 1e6).toFixed(1)} MB)`);
    } catch (e) {
      failed.push(j);
      console.warn(`✗ ${j.name}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

console.log(`\n완료 ${done}개, 실패 ${failed.length}개 → ${RAW}`);
if (failed.length) {
  console.log('\n실패한 파일은 아래 페이지에서 직접 받아 data/raw/ 폴더에 넣은 뒤 `npm run build-data` 를 실행하세요.');
  console.log('  버스루트:   https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N07-2022.html');
  console.log('  버스정류장: https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P11-2022.html');
  process.exitCode = 1;
}
