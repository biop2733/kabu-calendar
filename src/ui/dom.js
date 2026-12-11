// 画面の部品。利用者の文字は必ず文字のノード（createTextNode）・value で入れる（innerHTML などは使わない）
import { parseYmd, weekday } from '../core/util.js';

// h('div', { class: 'x', 'data-role': 'y', onclick: fn }, '文字', 子要素, [配列も可])
// ・on で始まる関数はイベント。value・checked は子を入れた後にプロパティで入れる（select でも効くように）
// ・null・undefined・false の属性と子は飛ばす。true の属性は空文字で付ける
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  const late = [];
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') late.push([k, v]);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  uiAppend(el, children);
  for (const [k, v] of late) el[k] = k === 'value' ? String(v) : !!v;
  return el;
}

function uiAppend(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) uiAppend(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

const UI_WD = ['日', '月', '火', '水', '木', '金', '土'];

// '2026-03-13' → '3/13(金)'
export function fmtMd(date) {
  const { m, d } = parseYmd(date);
  return `${m}/${d}(${UI_WD[weekday(date)]})`;
}

// '2026-03-13' → '金'
export function wdName(date) {
  return UI_WD[weekday(date)];
}

// '2026-12-11' → '12月11日（金）'（ヘッダーの日付）
export function fmtDayLong(date) {
  const { m, d } = parseYmd(date);
  return `${m}月${d}日（${UI_WD[weekday(date)]}）`;
}

// ---- 線画のアイコン（SVG を JS で作る。外部ファイル・アイコンフォントは使わない） ----
// h() は HTML の要素しか作らないので、SVG はこちらで作る（属性は setAttribute、子は SVG の要素だけ）
const UI_SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs, ...children) {
  const el = document.createElementNS(UI_SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c) el.appendChild(c);
  }
  return el;
}

// 24×24 の枠に描く線（色・太さは CSS の .ico。stroke は文字と同じ色）
const UI_ICONS = {
  home: [['path', { d: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z' }]],
  month: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 3 }], ['path', { d: 'M3 10h18M8 3v4M16 3v4' }]],
  stock: [['path', { d: 'M3 17l6-6 4 4 8-8' }], ['path', { d: 'M15 7h6v6' }]],
  stocks: [['path', { d: 'M3 17l6-6 4 4 8-8' }], ['path', { d: 'M15 7h6v6' }]],   // ナビの「銘柄」（ロゴと同じ右上がりの折れ線）
  notes: [['path', { d: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z' }], ['path', { d: 'M5 17a3 3 0 0 1 3-3h11' }]],
  reviews: [['path', { d: 'M3 12a9 9 0 1 0 3-6.7' }], ['path', { d: 'M3 4v5h5' }]],
  search: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'm16.5 16.5 4.5 4.5' }]],
  settings: [['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }], ['circle', { cx: 15, cy: 7, r: 2 }], ['circle', { cx: 9, cy: 17, r: 2 }]],
  arrow: [['path', { d: 'M5 12h14M13 6l6 6-6 6' }]],
};

// icon('home') → <svg class="ico">（読み上げない飾り）
export function icon(name, cls = 'ico') {
  return svgEl('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
    (UI_ICONS[name] || []).map(([tag, a]) => svgEl(tag, a)));
}

export function stars(n) {
  return '★'.repeat(Math.max(0, Math.min(3, Number(n) || 0)));
}

export const uiClone = v => JSON.parse(JSON.stringify(v));

// ラベル＋入力欄の組（縦に積む）
export function field(label, control, hint) {
  return h('label', { class: 'fl' }, h('span', { class: 'fl-cap' }, label), control, hint || null);
}

// ---- 入力欄とデータを結ぶ ----
// 打つたびに欄の値をそのまま記録の項目として保存する欄は、いつもデータ（sync.db）の中身を映す。
// 古い値のまま打ち続けると、読み直し・統合で入った別の端末の文を次の1打で消すため
// bindValue(el, read)：read() は、いまのデータでその欄に出す文字を返す
// refreshBound(root)：root の中の結んだ欄のうち、値がデータと違う物をデータの値に差し替える（入力中も）。差し替えた数を返す
//   フォーカスは保つ。カーソルは、その前の文字が変わっていなければ同じ位置、変わっていれば末尾
const UI_BOUND = new WeakMap();

export function bindValue(el, read) {
  UI_BOUND.set(el, read);
  el.setAttribute('data-bound', '');
  el.value = uiShownValue(el, read());
  return el;
}

// 欄に入れたときに読み出される形（textarea は改行を LF に、1行の input は改行を落とす）にそろえる
function uiShownValue(el, v) {
  const probe = document.createElement(el.tagName);
  if (el.tagName === 'INPUT') probe.type = el.type;
  probe.value = v === null || v === undefined ? '' : String(v);
  return probe.value;
}

export function refreshBound(root) {
  let n = 0;
  for (const el of root.querySelectorAll('[data-bound]')) {
    const read = UI_BOUND.get(el);
    if (!read) continue;
    const want = uiShownValue(el, read());
    const was = el.value;
    if (want === was) continue;
    const focused = document.activeElement === el;
    const { selectionStart: s, selectionEnd: e, scrollTop } = el;
    el.value = want;
    if (focused) {
      if (want.slice(0, e) === was.slice(0, e)) {
        el.setSelectionRange(s, e);
        el.scrollTop = scrollTop;
      } else {
        el.setSelectionRange(want.length, want.length);
      }
    }
    n++;
  }
  return n;
}
