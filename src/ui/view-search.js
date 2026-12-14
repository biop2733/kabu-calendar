// 検索（設計書 8.6）。#/search
// ・文字で全文検索（searchAll）。絞り込みは年・重要度・カテゴリ・種類。打つたびに探し直す
// ・結果を押すと該当する画面を開く：定例・記録・臨時 → 月ページの詳細、月の振り返り → 月ページのその月の「今月の振り返り」の欄（?rv=1）、
//   年の総括 → 振り返りの画面の総括の欄（#/reviews/<年>?m=0）、ルール・格言 → その1件に印、
//   銘柄・銘柄のメモ → 銘柄の詳細（種類「銘柄」は銘柄とメモの両方）
// ・問い合わせと絞り込みは開いているあいだだけ覚える（戻ったとき結果が残る）
import { h, clear } from './dom.js';
import { parseYmd } from '../core/util.js';
import { alive, placeYear } from '../core/model.js';
import { searchAll } from '../core/search.js';
import { monthHash } from './view-month.js';
import { stockHash } from './view-stocks.js';

const findState = { q: '', year: '', imp: '', cat: '', type: '' };
const FIND_TYPES = [['template', '定例'], ['entry', '年の記録'], ['adhoc', '臨時'], ['review', '振り返り'], ['note', 'ルール・格言'], ['stock', '銘柄']];
const FIND_TYPE_NAME = { ...Object.fromEntries(FIND_TYPES), stockNote: '銘柄のメモ' };

export function renderSearch(ctx, el) {
  ctx.setTitle('検索');
  const years = Object.keys(ctx.db.years).map(Number).filter(Number.isFinite).sort((a, b) => b - a);
  const cats = alive(ctx.db.master.categories).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (findState.year && !years.includes(Number(findState.year))) findState.year = '';
  if (findState.cat && !cats.some(c => c.id === findState.cat)) findState.cat = '';
  const qIn = h('input', { class: 'fld s-q', type: 'search', 'data-role': 'q', 'aria-label': '探す文字', autocomplete: 'off', value: findState.q });
  const sel = (role, label, key, options) => h('select', { class: 'fld', 'data-role': role, 'aria-label': label, value: findState[key],
    onchange: e => {
      findState[key] = e.target.value;
      run();
    } }, options.map(([v, l]) => h('option', { value: v }, l)));
  const bar = h('div', { class: 's-bar' }, qIn,
    sel('filter-year', '年', 'year', [['', 'すべての年'], ...years.map(y => [String(y), `${y}年`])]),
    sel('filter-importance', '重要度', 'imp', [['', 'すべての重要度'], ['2', '★★以上'], ['3', '★★★だけ']]),
    sel('filter-category', 'カテゴリ', 'cat', [['', 'すべてのカテゴリ'], ...cats.map(c => [c.id, c.name])]),
    sel('filter-type', '種類', 'type', [['', 'すべての種類'], ...FIND_TYPES]));
  const count = h('div', { class: 'hint', 'data-role': 'count', 'aria-live': 'polite' });
  const results = h('div', { class: 's-results', 'data-role': 'results' });
  const run = () => {
    findState.q = qIn.value;
    clear(results);
    if (!qIn.value.trim()) {
      count.textContent = '文字を入れて探す';
      return;
    }
    const f = {};
    if (findState.year) f.year = Number(findState.year);
    if (findState.imp) f.minImportance = Number(findState.imp);
    if (findState.cat) f.categoryId = findState.cat;
    if (findState.type) f.type = findState.type;
    const cal = ctx.cal();
    const list = searchAll(ctx.db, qIn.value, f, cal);
    count.textContent = `${list.length}件`;
    const places = new Map();
    for (const r of list) results.appendChild(findResult(ctx, r, cal, places));
  };
  qIn.addEventListener('input', run);
  el.appendChild(h('div', { class: 'stack search' }, bar, count, results));
  run();
}

// 定例の結果は年を持たないので、今年（無ければ記録のある新しい年）の位置で開く
function findHref(ctx, r, cal, places) {
  if (r.type === 'review') return r.month ? monthHash(r.year, r.month, { rv: 1 }) : `#/reviews/${r.year}?m=0`;
  if (r.type === 'stock' || r.type === 'stockNote') return stockHash({ s: r.stockId });
  if (r.type === 'note') {
    const n = ctx.db.master.notes.find(x => x.id === r.noteId);
    return `#/notes/${n && n.kind === 'proverb' ? 'proverb' : 'rule'}?id=${encodeURIComponent(r.noteId)}`;
  }
  const placed = y => {
    if (!places.has(y)) places.set(y, placeYear(ctx.db, y, cal));
    return places.get(y).find(i => i.key === r.itemKey) || null;
  };
  const ty = parseYmd(ctx.today).y;
  const cands = r.year != null ? [r.year] : [ty, ...Object.keys(ctx.db.years).map(Number).filter(y => y !== ty).sort((a, b) => b - a)];
  for (const y of cands) {
    const it = placed(y);
    if (it) return monthHash(y, it.month, { d: r.itemKey });
  }
  return monthHash(cands[0], r.month || 1, { d: r.itemKey });
}

function findResult(ctx, r, cal, places) {
  let where = '';
  if (r.type === 'template') where = `${r.month}月`;
  else if (r.type === 'note' || r.type === 'stock') where = '';
  else if (r.type === 'review') where = r.month ? `${r.year}年${r.month}月` : `${r.year}年`;
  else where = `${r.year}年${r.month}月`;
  return h('a', { class: 'card s-item', 'data-role': 'result', 'data-type': r.type, href: findHref(ctx, r, cal, places) },
    h('div', { class: 's-meta' }, h('span', { class: 'm-tag' }, FIND_TYPE_NAME[r.type] || r.type), where ? h('span', {}, where) : null),
    h('div', { class: 's-title' }, r.title || '（本文が空）'),
    r.snippet ? h('div', { class: 's-snip' }, r.snippet) : null);
}
