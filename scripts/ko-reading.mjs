// 일본어 → 한국어 발음(한글) 자동 변환
// kuromoji 형태소 분석으로 한자 읽기(가타카나)를 얻고, 외래어 표기법에 가깝게 한글로 바꿉니다.
// 고유명사 읽기는 사전에 따라 틀릴 수 있습니다.
import kuromoji from 'kuromoji';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DIC = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');

// [중간, 어두] 표기. 어두 표기가 없으면 같음
const T = {
  ア:'아',イ:'이',ウ:'우',エ:'에',オ:'오',
  カ:['카','가'],キ:['키','기'],ク:['쿠','구'],ケ:['케','게'],コ:['코','고'],
  ガ:'가',ギ:'기',グ:'구',ゲ:'게',ゴ:'고',
  サ:'사',シ:'시',ス:'스',セ:'세',ソ:'소',ザ:'자',ジ:'지',ズ:'즈',ゼ:'제',ゾ:'조',
  タ:['타','다'],チ:['치','지'],ツ:'쓰',テ:['테','데'],ト:['토','도'],
  ダ:'다',ヂ:'지',ヅ:'즈',デ:'데',ド:'도',
  ナ:'나',ニ:'니',ヌ:'누',ネ:'네',ノ:'노',ハ:'하',ヒ:'히',フ:'후',ヘ:'헤',ホ:'호',
  バ:'바',ビ:'비',ブ:'부',ベ:'베',ボ:'보',パ:'파',ピ:'피',プ:'푸',ペ:'페',ポ:'포',
  マ:'마',ミ:'미',ム:'무',メ:'메',モ:'모',ヤ:'야',ユ:'유',ヨ:'요',
  ラ:'라',リ:'리',ル:'루',レ:'레',ロ:'로',ワ:'와',ヲ:'오',ヴ:'부',
  ァ:'아',ィ:'이',ゥ:'우',ェ:'에',ォ:'오',ャ:'야',ュ:'유',ョ:'요',
};
const Y = { ャ: 'ㅑ', ュ: 'ㅠ', ョ: 'ㅛ' };
const SP = { // 특수 조합
  シャ:'샤',シュ:'슈',ショ:'쇼',シェ:'셰',ジャ:'자',ジュ:'주',ジョ:'조',ジェ:'제',
  チャ:['차','자'],チュ:['추','주'],チョ:['초','조'],チェ:['체','제'],
  ファ:'파',フィ:'피',フェ:'페',フォ:'포',ティ:'티',ディ:'디',トゥ:'투',ドゥ:'두',
  ウィ:'위',ウェ:'웨',ウォ:'워',ヴァ:'바',ヴィ:'비',ヴェ:'베',ヴォ:'보',
};
const MED = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
function decompose(ch) { const c = ch.charCodeAt(0) - 0xac00; return [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28]; }
const compose = (i, m, f) => String.fromCharCode(0xac00 + (i * 21 + m) * 28 + f);
function withMedial(syl, jamo) { const [i] = decompose(syl); return compose(i, MED.indexOf(jamo), 0); }
function addFinal(out, f) {
  const last = out[out.length - 1];
  if (!last || last < '가' || last > '힣') return false;
  const [i, m, ff] = decompose(last);
  if (ff) return false;
  out[out.length - 1] = compose(i, m, f);
  return true;
}
const pick = (v, initial) => (Array.isArray(v) ? v[initial ? 1 : 0] : v);
const vowelOf = (s) => (s >= '가' && s <= '힣' ? MED[decompose(s)[1]] : '');

export function kanaToHangul(kana) {
  const s = kana.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const out = [];
  let initial = true;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (c === 'ン') { if (!addFinal(out, 4)) out.push('응'); continue; }
    if (c === 'ッ') { addFinal(out, 19); continue; }
    if (c === 'ー') continue;
    // 장음 생략: 오우/오오 → 오, 우우 → 우
    if ((c === 'ウ' || c === 'オ') && !initial && ['ㅗ', 'ㅛ'].includes(vowelOf(out[out.length - 1]))) continue;
    if (c === 'ウ' && !initial && ['ㅜ', 'ㅠ', 'ㅡ'].includes(vowelOf(out[out.length - 1]))) continue;
    if (n && SP[c + n]) { out.push(pick(SP[c + n], initial)); i++; initial = false; continue; }
    if (n && Y[n] && T[c] && 'キギニヒビピミリ'.includes(c)) { out.push(withMedial(pick(T[c], initial), Y[n])); i++; initial = false; continue; }
    if (T[c]) { out.push(pick(T[c], initial)); initial = false; continue; }
    out.push(c);
    initial = !/[゠-ヿ]/.test(c);
  }
  return out.join('');
}

const FIX = [[/（/g, '('], [/）/g, ')'], [/바스/g, '버스']];
// 뜻으로 옮기는 게 자연스러운 낱말 (attach: 앞 말에 붙여 씀)
const WORDS = {
  駅: ['역', true], 前: ['앞', false], 交通局: ['교통국', false], 交通: ['교통', false], 市: ['시', true], 区: ['구', true],
  都: ['도', true], 府: ['부', true], 県: ['현', true], 町: ['정', true], 村: ['촌', true],
  営業所: ['영업소', false], 病院: ['병원', false], 小学校: ['초등학교', false], 中学校: ['중학교', false],
  高校: ['고교', false], 高等学校: ['고등학교', false], 大学: ['대학', false], 公園: ['공원', false], 入口: ['입구', false],
  循環: ['순환', false], 線: ['선', true], 系統: ['계통', false], 役所: ['관공서', false], 役場: ['관공서', false],
  市役所: ['시청', false], 区役所: ['구청', false], 空港: ['공항', false], 港: ['항', true], 団地: ['단지', false],
  神社: ['신사', false], 寺: ['사', true], 温泉: ['온천', false], 北口: ['북쪽 출구', false], 南口: ['남쪽 출구', false],
  東口: ['동쪽 출구', false], 西口: ['서쪽 출구', false], 中央口: ['중앙 출구', false], 行き: ['행', true], 経由: ['경유', false],
  バス: ['버스', false], 丁目: ['초메', true], センター: ['센터', false], 通り: ['도리', true], 橋: ['바시', true], 局: ['국', true], 口: ['출구', false], 株式会社: ['', false], 有限会社: ['', false], 株: ['', false], 有: ['', false],
};

let tokenizer;
export async function initReading() {
  tokenizer = await new Promise((res, rej) => kuromoji.builder({ dicPath: DIC }).build((e, t) => (e ? rej(e) : res(t))));
}
const cache = new Map();
export function toKorean(text) {
  if (!text) return '';
  if (cache.has(text)) return cache.get(text);
  let corp = '';
  const lead = /^\s*[（(](株|有)[）)]/.test(text) || /^\s*(株式会社|有限会社)/.test(text);
  const src = text.replace(/[（(](株|有)[）)]|株式会社|有限会社/g, (m, k) => { corp = k === '有' || m === '有限会社' ? '(유)' : '(주)'; return ' '; });
  const parts = [];
  for (const t of tokenizer.tokenize(src)) {
    if (/^\s+$/.test(t.surface_form)) { parts.push(' '); continue; }
    const w = WORDS[t.surface_form];
    let piece, attach = false;
    if (w) { [piece, attach] = w; if (!piece) continue; }
    else {
      const reading = t.reading && t.reading !== '*' ? t.reading : /^[぀-ヿ]+$/.test(t.surface_form) ? t.surface_form : null;
      piece = reading ? kanaToHangul(reading) : t.surface_form;
    }
    const prev = parts[parts.length - 1];
    // 한글끼리는 띄어 쓰고(뜻 옮김 접미어는 붙임), 숫자·기호는 붙임
    if (!attach && prev && /[가-힣]$/.test(prev) && /^[가-힣]/.test(piece)) parts.push(' ');
    if (attach && prev === ' ') parts.pop();
    parts.push(piece);
  }
  let ko = parts.join('');
  for (const [a, b] of FIX) ko = ko.replace(a, b);
  ko = ko.replace(/\s+/g, ' ').trim();
  if (corp) ko = lead ? `${corp} ${ko}` : `${ko} ${corp}`;
  if (cache.size < 200000) cache.set(text, ko);
  return ko;
}
