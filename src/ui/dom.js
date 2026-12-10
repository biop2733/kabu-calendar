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

export function stars(n) {
  return '★'.repeat(Math.max(0, Math.min(3, Number(n) || 0)));
}

export const uiClone = v => JSON.parse(JSON.stringify(v));

// ラベル＋入力欄の組（縦に積む）
export function field(label, control, hint) {
  return h('label', { class: 'fl' }, h('span', { class: 'fl-cap' }, label), control, hint || null);
}
