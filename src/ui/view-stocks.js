// 銘柄（銘柄管理の設計 §5）。#/stocks（詳細は ?s=<id>、追加は ?add=1）
// ・一覧：状態の切り替え（見張り中＝監視中と保有中／保有中／見送り／すべて）・タグ・文字で絞る。PC は表、スマホはカード
//   並びは sortStocks（帯の中 → 距離の近い順 → 優先度 → コード）。帯の中の銘柄は★★★の行と同じ淡いピンク地＋左のピンクの線
// ・詳細：PC は一覧の右、スマホは全画面。各欄は打つたびに保存（欄を離れたらすぐ保存を試みる）。計算した値はグレーの欄
//   普段出す欄：コード・銘柄名・状態・狙う価格帯と距離・今の株価と書いた日・予定（決算発表日・権利確定月）・メモ。
//   ほかの欄（優先度・損切り・利確・取得単価と損益・狙う理由・タグ）は「詳しく」の折りたたみの中（初めは閉じる。
//   開いた状態は開いているあいだだけ覚える＝描き直しても閉じない。閉じていても欄は残すので値は消えない）
// ・メモ：追加すると years/<今日の年>.json の stockNotes に入る。株価を書いたら銘柄の株価・日付も書き換える（メモの日付が、銘柄の株価を書いた日と同じか新しいときだけ）
// ・削除は deleted: true（メモは残すが、どの画面にも出さない）
import { h, clear, fmtMd, stars, uiClone, field, bindValue, icon } from './dom.js';
import { newId, parseYmd, weekOfDay } from '../core/util.js';
import { alive } from '../core/model.js';
import { normCode, parsePrice, stockZone, stockRangeBad, holdState, priceAge, sortStocks, stockEvents, stockNotesOf, fmtNum, fmtYen, fmtPct, stockLabel } from '../core/stocks.js';

export const STOCK_STATUS = [['watch', '監視中'], ['hold', '保有中'], ['pass', '見送り']];
const STOCK_STATUS_NAME = Object.fromEntries(STOCK_STATUS);
const STOCK_FILTERS = [['active', '見張り中'], ['hold', '保有中'], ['pass', '見送り'], ['all', 'すべて']];
const STOCK_OLD_DAYS = 7;   // これより古い株価は日付を薄い文字で「n日前」

// 絞り込みは開いているあいだだけ覚える（端末には残さない）
const stockFilter = { status: 'active', tag: '', q: '' };
let stockState = null;
let stockPushed = false;    // 詳細・追加をこの画面から開いた（閉じるときは履歴を1つ戻す）
let stockEditNote = '';     // 編集中のメモの id
let stockMoreOpen = false;  // 詳細の「詳しく」を開いている（開いているあいだだけ覚える。端末には残さない）

export function stockHash(p = {}) {
  const q = new URLSearchParams();
  if (p.s) q.set('s', p.s);
  if (p.add) q.set('add', '1');
  const s = q.toString();
  return `#/stocks${s ? `?${s}` : ''}`;
}

// 価格帯に入っている（見送りを除く）。ホームのタイルの数と一覧の印はこれでそろえる
export function stockIsIn(s) {
  return s.status !== 'pass' && stockZone(s).kind === 'in';
}

const stocksAlive = ctx => alive(ctx.db.master.stocks);
const stocksFind = (ctx, id) => stocksAlive(ctx).find(s => s.id === id) || null;

export function renderStocks(ctx, el, route) {
  ctx.setTitle('銘柄');
  const open = !!(route.params.get('s') || route.params.get('add'));
  if (!open) stockPushed = false;
  const st = { ctx, el, route };
  stockState = st;
  st.list = h('div', { class: 'sk-list', 'data-role': 'stock-list' });
  st.side = h('div', { class: 'm-side' });
  st.head = h('div', { class: 'sk-head', 'data-role': 'stock-head' });
  st.lay = h('div', { class: 'm-lay' }, h('div', { class: 'm-body' }, st.head, st.list), st.side);
  el.appendChild(h('div', { class: 'stocks' }, st.lay));
  stocksDrawHead(st);
  stocksDrawList(st);
  stocksDrawSide(st);
}

// ?s= などが替わっただけなら、詳細だけを差し替える
export function updateStocks(ctx, el, route) {
  const st = stockState;
  if (!st || st.el !== el) return false;
  st.route = route;
  if (!route.params.get('s') && !route.params.get('add')) stockPushed = false;
  stocksDrawSide(st);
  stocksMarkSelected(st);
  return true;
}

function stocksOpen(st, params) {
  const open = !!(st.route.params.get('s') || st.route.params.get('add'));
  if (!open) stockPushed = true;
  st.ctx.go(stockHash(params), { replace: open });
}

function stocksClose(st) {
  if (stockPushed) {
    stockPushed = false;
    history.back();
  } else {
    st.ctx.go(stockHash(), { replace: true });
  }
}

function stocksMarkSelected(st) {
  const id = st.route.params.get('s');
  for (const el of st.list.querySelectorAll('[data-role="stock"]')) el.classList.toggle('sel', !!id && el.dataset.id === id);
}

// ---- 一覧 ----
const stocksTags = ctx => [...new Set(stocksAlive(ctx).flatMap(s => (Array.isArray(s.tags) ? s.tags : [])))].sort();
const stocksNorm = s => String(s ?? '').normalize('NFKC').toLowerCase();

function stocksPass(s) {
  const f = stockFilter;
  if (f.status === 'active' && s.status !== 'watch' && s.status !== 'hold') return false;
  if ((f.status === 'hold' || f.status === 'pass') && s.status !== f.status) return false;
  if (f.tag && !(Array.isArray(s.tags) && s.tags.includes(f.tag))) return false;
  const q = stocksNorm(f.q).trim();
  return !q || stocksNorm(`${s.code} ${s.name}`).includes(q);
}

function stocksDrawHead(st) {
  const { ctx } = st;
  const box = clear(st.head);
  const add = h('button', { type: 'button', class: 'btn primary', 'data-role': 'stock-add', onclick: () => stocksOpen(st, { add: 1 }) }, '銘柄を追加');
  if (!stocksAlive(ctx).length) {   // 0件のときは「銘柄を追加」だけ
    box.appendChild(h('div', { class: 'btns' }, add));
    return;
  }
  const seg = h('div', { class: 'seg', 'data-role': 'stock-filter-status', role: 'group', 'aria-label': '状態' },
    STOCK_FILTERS.map(([v, label]) => h('button', { type: 'button', 'data-value': v, 'aria-pressed': String(stockFilter.status === v), onclick: () => {
      stockFilter.status = v;
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.value === v));
      stocksDrawList(st);
    } }, label)));
  st.tagSel = h('select', { class: 'fld', 'data-role': 'stock-filter-tag', 'aria-label': 'タグ', onchange: e => {
    stockFilter.tag = e.target.value;
    stocksDrawList(st);
  } });
  const q = h('input', { class: 'fld sk-q', type: 'search', 'data-role': 'stock-filter-q', 'aria-label': 'コード・名前で絞る',
    placeholder: 'コード・名前', autocomplete: 'off', value: stockFilter.q });
  q.addEventListener('input', () => {
    stockFilter.q = q.value;
    stocksDrawList(st);
  });
  box.append(seg, h('div', { class: 'sk-filters' }, st.tagSel, q), add);
}

// タグの選択肢は描き直すたびに作り直す（詳細でタグを足したとき）
function stocksFillTags(st) {
  const sel = st.tagSel;
  if (!sel) return;
  const tags = stocksTags(st.ctx);
  if (stockFilter.tag && !tags.includes(stockFilter.tag)) stockFilter.tag = '';
  clear(sel);
  sel.appendChild(h('option', { value: '' }, 'すべてのタグ'));
  for (const t of tags) sel.appendChild(h('option', { value: t }, t));
  sel.value = stockFilter.tag;
}

function stocksDrawList(st) {
  const { ctx } = st;
  const box = clear(st.list);
  const all = stocksAlive(ctx);
  if (!all.length) {
    if (st.head.querySelector('[data-role="stock-filter-status"]')) stocksDrawHead(st);
    return;
  }
  if (!st.head.querySelector('[data-role="stock-filter-status"]')) stocksDrawHead(st);
  stocksFillTags(st);
  const list = sortStocks(all.filter(stocksPass), ctx.today);
  if (!list.length) {
    box.appendChild(h('div', { class: 'card hint', 'data-role': 'stock-none' }, '当てはまる銘柄なし'));
    return;
  }
  if (ctx.isPc()) {
    box.appendChild(h('div', { class: 'card sk-tablecard' }, h('table', { class: 'm-table sk-table' },
      h('colgroup', {}, h('col', { class: 'w-code' }), h('col'), h('col', { class: 'w-pri' }), h('col', { class: 'w-band' }), h('col', { class: 'w-price' }), h('col', { class: 'w-dist' })),
      h('thead', {}, h('tr', {}, ['コード', '銘柄', '優先度', '狙う価格帯', '株価', '距離・損益'].map(t => h('th', {}, t)))),
      h('tbody', {}, list.map(s => stocksRow(st, s))))));
  } else {
    box.appendChild(h('div', { class: 'm-cards' }, list.map(s => stocksCard(st, s))));
  }
  stocksMarkSelected(st);
}

// Enter・スペースで押せるようにする
const stocksKeys = fn => e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

export function stockBandText(s) {
  const lo = fmtNum(s.rangeLow);
  const hi = fmtNum(s.rangeHigh);
  if (lo && hi) return `${lo}〜${hi}円`;
  if (lo) return `${lo}円〜`;
  if (hi) return `〜${hi}円`;
  return '';
}

// 株価を書いた日：7日以内は「12/10」、それより古いと薄い文字で「8日前」
function stocksPriceDate(ctx, s) {
  if (!s.priceDate) return null;
  const age = priceAge(s, ctx.today);
  if (age !== null && age > STOCK_OLD_DAYS) return h('span', { class: 'sk-pdate old', 'data-role': 'price-date' }, `${age}日前`);
  return h('span', { class: 'sk-pdate', 'data-role': 'price-date' }, fmtMd(s.priceDate).replace(/\(.\)$/, ''));
}

// 距離・損益の文字（一覧）。保有中で取得単価があれば損益（損切りはピンクの注意、利確はターコイズの完了の色）
// 見送りは出さない（一覧も詳細も空。帯の中のピンクの印も付けない）
export function stockDistance(s) {
  if (s.status === 'pass') return [];
  const pnl = stocksPnlEl(s);
  return [pnl, stocksZoneEl(s, !!pnl)].filter(Boolean);
}

// 損益のピル（保有中で取得単価と株価があるときだけ。無ければ null）
function stocksPnlEl(s) {
  const hs = s.status === 'hold' ? holdState(s) : null;
  if (!hs || hs.pnlPct === null) return null;
  const sign = hs.pnlPct > 0 && fmtPct(hs.pnlPct) !== '0.0%' ? '+' : '';
  const hit = hs.hit === 'stop' ? '・損切り' : hs.hit === 'take' ? '・利確' : '';
  return h('span', { class: `sk-pnl${hs.hit ? ` ${hs.hit}` : ''}`, 'data-role': 'pnl' }, `${sign}${fmtPct(hs.pnlPct)}${hit}`);
}

// 距離のピル。onlyIn なら「価格帯の中」だけ（一覧で損益を出す行は、上・下の距離を出さない）
function stocksZoneEl(s, onlyIn) {
  const z = stockZone(s);
  if (z.kind === 'in') return h('span', { class: 'sk-zone in', 'data-role': 'zone' }, '価格帯の中');
  if (onlyIn) return null;
  if (z.kind === 'above') return h('span', { class: 'sk-zone', 'data-role': 'zone' }, `あと ${fmtPct(z.pct)}`);
  if (z.kind === 'below') return h('span', { class: 'sk-zone', 'data-role': 'zone' }, `下限より ${fmtPct(z.pct)} 下`);
  return null;
}

const stocksStatusPill = s => h('span', { class: `sk-st ${s.status}`, 'data-role': 'status' }, STOCK_STATUS_NAME[s.status] || s.status);
const stocksTagPills = s => (Array.isArray(s.tags) ? s.tags : []).map(t => h('span', { class: 'sk-tag' }, t));

function stocksRowAttrs(st, s) {
  const open = () => stocksOpen(st, { s: s.id });
  return { 'data-role': 'stock', 'data-id': s.id, 'data-zone': s.status === 'pass' ? 'none' : stockIsIn(s) ? 'in' : stockZone(s).kind, tabindex: '0', onclick: open, onkeydown: stocksKeys(open) };
}

function stocksRow(st, s) {
  const tags = stocksTagPills(s);
  return h('tr', { class: `m-row sk-row${stockIsIn(s) ? ' in' : ''}`, ...stocksRowAttrs(st, s) },
    h('td', { class: 'sk-code' }, s.code),
    h('td', {}, h('div', { class: 'sk-name-line' }, h('span', { class: 'sk-name' }, s.name), stocksStatusPill(s)),
      tags.length ? h('div', { class: 'sk-tags' }, tags) : null),
    h('td', { class: 'm-c-imp' }, stars(s.priority)),
    h('td', { class: 'sk-band' }, stockBandText(s)),
    h('td', { class: 'sk-price' }, s.price != null ? h('span', { class: 'sk-pval' }, fmtYen(s.price)) : null, stocksPriceDate(st.ctx, s)),
    h('td', { class: 'sk-dist', 'data-role': 'dist' }, stockDistance(s)));
}

function stocksCard(st, s) {
  const tags = stocksTagPills(s);
  const band = stockBandText(s);
  const dist = stockDistance(s);
  return h('div', { class: `m-card sk-card${stockIsIn(s) ? ' in' : ''}`, role: 'button', ...stocksRowAttrs(st, s) },
    h('div', { class: 'sk-card-1' }, h('span', { class: 'sk-code' }, s.code), h('span', { class: 'sk-name' }, s.name), h('span', { class: 'm-imp' }, stars(s.priority))),
    h('div', { class: 'sk-card-2' }, stocksStatusPill(s), band ? h('span', { class: 'sk-band' }, band) : null,
      s.price != null ? h('span', { class: 'sk-price' }, h('span', { class: 'sk-pval' }, fmtYen(s.price)), stocksPriceDate(st.ctx, s)) : null),
    dist.length || tags.length ? h('div', { class: 'sk-card-3' }, dist.length ? h('span', { class: 'sk-dist', 'data-role': 'dist' }, dist) : null, tags) : null);
}

// ---- 詳細・追加 ----
function stocksDrawSide(st) {
  const box = clear(st.side);
  const p = st.route.params;
  const id = p.get('s');
  const add = p.get('add');
  st.lay.classList.toggle('has-side', !!(id || add));
  if (add) {
    box.appendChild(stocksAddForm(st));
    return;
  }
  if (!id) return;
  const s = stocksFind(st.ctx, id);
  if (!s) {
    box.appendChild(h('div', { class: 'd-panel', 'data-role': 'stock-detail' },
      h('div', { class: 'd-head' }, h('button', { type: 'button', class: 'btn small', 'data-role': 'back', onclick: () => stocksClose(st) },
        st.ctx.isPc() ? '閉じる' : '戻る'), h('h2', {}, '見つからない'))));
    return;
  }
  box.appendChild(stocksDetail(st, s));
}

// 打った文字をデータの値に読み替えて保存する欄。読み替えた値がデータと同じあいだは打った文字のまま出す
// （「２，５００」を打っている最中に「2500」へ書き換えない）。読めない文字はエラーの色で残し、保存しない。
// データが外から変わったら（読み直し・統合）データの値を出す。resync() は自分で値を書き換えたときに欄をそろえる
// check(文字)：保存できない文字なら { cls: 'err'（エラーの色）か 'req'（必須未入力のピンクの枠）, msg }、よければ null。既定は価格
// invalid()：保存した値どうしの誤り（下限＞上限）。true ならエラーの色。paint() で塗り直す
const STOCK_PRICE_MSG = '数で書く（例 2,500。小数は1桁まで）';
const stocksPriceCheck = t => (Number.isNaN(parsePrice(t)) ? { cls: 'err', msg: STOCK_PRICE_MSG } : null);

function stocksParsed(el, { read, parse, format, save, hint, check = stocksPriceCheck, invalid }) {
  let draft = null;
  let problem = null;   // 打った文字の誤り
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const paint = () => {
    el.classList.toggle('err', (!!problem && problem.cls === 'err') || (!problem && !!invalid && invalid()));
    el.classList.toggle('req', !!problem && problem.cls === 'req');
    if (hint) {
      hint.className = problem ? `hint ${problem.cls}` : 'hint';
      hint.textContent = problem ? problem.msg : '';
    }
  };
  const bad = p => {
    problem = p;
    paint();
  };
  bindValue(el, () => {
    const v = read();
    if (draft && same(draft.value, v)) return draft.text;
    if (draft) bad(null);
    draft = null;
    return format(v);
  });
  el.addEventListener('input', () => {
    const p = check(el.value);
    if (p) {
      bad(p);
      draft = { text: el.value, value: read() };
      return;
    }
    const v = parse(el.value);
    bad(null);
    draft = { text: el.value, value: v };
    if (!same(v, read())) save(v);
  });
  el.addEventListener('change', () => {
    if (problem) return;
    draft = null;
    el.value = format(read());
  });
  paint();
  return {
    el,
    paint,
    resync() {
      draft = null;
      bad(null);
      el.value = format(read());
    },
  };
}

const stocksPriceEl = name => h('input', { class: 'fld num', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'data-field': name });
// タグの入力：空白・読点・カンマで区切る（全角は半角にそろえる）
export const stockTagsOf = text => [...new Set(String(text ?? '').normalize('NFKC').split(/[\s、,]+/).map(t => t.trim()).filter(Boolean))];

function stocksHead(ctx, title, onClose, extra) {
  return h('div', { class: 'd-head' },
    h('button', { type: 'button', class: 'btn small', 'data-role': 'back', onclick: onClose }, ctx.isPc() ? '閉じる' : '戻る'),
    h('h2', {}, title), extra || null);
}

function stocksDetail(st, s0) {
  const { ctx } = st;
  const id = s0.id;
  const cur = () => (ctx.db.master.stocks || []).find(x => x.id === id) || s0;
  const label = () => `銘柄 ${cur().code} を更新`;
  const save = patch => {
    ctx.edit('master.json', 'stocks', { ...uiClone(cur()), ...patch }, label());
    syncAuto();
    stocksDrawList(st);
  };
  const flush = () => ctx.sync.flush();

  // 状態・優先度（押し込み式）
  const status = h('div', { class: 'seg', 'data-field': 'status', role: 'group', 'aria-label': '状態' },
    STOCK_STATUS.map(([v, l]) => h('button', { type: 'button', 'data-value': v, 'aria-pressed': String(cur().status === v), onclick: () => {
      for (const b of status.children) b.setAttribute('aria-pressed', String(b.dataset.value === v));
      save({ status: v });
      flush();
    } }, l)));
  const priority = h('div', { class: 'imp-btns', 'data-field': 'priority', role: 'group', 'aria-label': '優先度' },
    [1, 2, 3].map(n => h('button', { type: 'button', 'data-value': n, 'aria-pressed': String(Number(cur().priority) === n), onclick: () => {
      for (const b of priority.children) b.setAttribute('aria-pressed', String(b.dataset.value === String(n)));
      save({ priority: n });
      flush();
    } }, stars(n))));

  // 証券コード・銘柄名（自分で書く欄）。コードは normCode で読み、読めない・ほかの銘柄と同じなら保存しない。銘柄名は空なら保存しない
  const textField = (name, label, opts) => {
    const hint = h('span', { class: 'hint' });
    const f = stocksParsed(h('input', { class: 'fld', type: 'text', 'data-field': name, autocomplete: 'off', ...opts.attrs }),
      { read: () => cur()[name] || '', parse: opts.parse, format: v => v || '', check: opts.check, hint, save: v => save({ [name]: v }) });
    f.el.addEventListener('change', flush);
    f.wrap = field(label, f.el, hint);
    return f;
  };
  const codeF = textField('code', '証券コード', { attrs: { inputmode: 'text', maxlength: 8 }, parse: normCode, check: t => {
    if (!String(t).trim()) return { cls: 'req', msg: 'コードを入れる' };
    const c = normCode(t);
    if (!c) return { cls: 'err', msg: '4文字の英数字（例 9999・999A）' };
    if (stocksAlive(ctx).some(x => x.id !== id && x.code === c)) return { cls: 'err', msg: '同じコードの銘柄がある' };
    return null;
  } });
  const nameF = textField('name', '銘柄名', { attrs: {}, parse: t => String(t).trim(),
    check: t => (String(t).trim() ? null : { cls: 'req', msg: '銘柄名を入れる' }) });

  // 価格の欄（自分で書く欄）。読めない文字はエラーの色で保存しない
  const priceField = (name, label, extra = {}, invalid) => {
    const hint = h('span', { class: 'hint' });
    const f = stocksParsed(stocksPriceEl(name), { read: () => cur()[name] ?? null, parse: parsePrice, format: fmtNum, hint, invalid,
      save: v => save({ [name]: v, ...(typeof extra === 'function' ? extra(v) : {}) }) });
    f.el.addEventListener('change', flush);
    f.wrap = field(label, f.el, hint);
    return f;
  };
  // 下限＞上限：両方をエラーの色にし、下に知らせる（入力した値は保存する。帯の中には数えない）
  const rangeBad = () => stockRangeBad(cur());
  const low = priceField('rangeLow', '狙う価格帯の下限（円）', {}, rangeBad);
  const high = priceField('rangeHigh', '狙う価格帯の上限（円）', {}, rangeBad);
  const rangeHint = h('span', { class: 'hint err sk-range-hint', 'data-role': 'range-hint' }, '下限が上限より大きい');
  const stop = priceField('stopLoss', '損切りの目安（円）');
  const take = priceField('takeProfit', '利確の目安（円）');
  const cost = priceField('costPrice', '取得単価（円）');
  const price = priceField('price', '今の株価（円）', v => ({ priceDate: v === null ? '' : ctx.today }));

  // 計算した値（グレー）。距離は普段の欄、損益は「詳しく」の中（保有中だけ。取得単価と並べる）
  const pdate = h('div', { class: 'fld auto', 'data-ref': 'priceDate' });
  const dist = h('div', { class: 'fld auto', 'data-ref': 'distance' });
  const pnl = h('div', { class: 'fld auto', 'data-ref': 'pnl' });
  const costWrap = h('div', { class: 'd-grid sk-cost' }, cost.wrap, field('損益', pnl));
  // 見出し・外部リンクはコード・銘柄名を直したら書き換える
  const title = h('span', {});
  const kabutan = h('a', { class: 'btn small', 'data-role': 'ext-link', target: '_blank', rel: 'noopener noreferrer' }, '株探');
  const yahoo = h('a', { class: 'btn small', 'data-role': 'ext-link', target: '_blank', rel: 'noopener noreferrer' }, 'Yahoo!ファイナンス');
  function syncAuto() {
    const s = cur();
    const age = priceAge(s, ctx.today);
    pdate.textContent = s.priceDate ? `${s.priceDate.replaceAll('-', '/')}${age !== null && age > 0 ? `（${age}日前）` : ''}` : '';
    const pass = s.status === 'pass';   // 見送りは距離・損益を出さない
    clear(dist).append(...[pass ? null : stocksZoneEl(s, false)].filter(Boolean));
    clear(pnl).append(...[pass ? null : stocksPnlEl(s)].filter(Boolean));
    costWrap.hidden = s.status !== 'hold';
    rangeHint.hidden = !rangeBad();
    low.paint();
    high.paint();
    clear(title).append(h('span', { class: 'sk-code' }, s.code), ' ', s.name);
    const code = encodeURIComponent(s.code);
    kabutan.setAttribute('href', `https://kabutan.jp/stock/?code=${code}`);
    yahoo.setAttribute('href', `https://finance.yahoo.co.jp/quote/${code}.T`);
  }

  const reason = bindValue(h('textarea', { class: 'fld', 'data-field': 'reason', rows: 4 }), () => cur().reason || '');
  reason.addEventListener('input', () => save({ reason: reason.value }));
  reason.addEventListener('change', flush);
  const tags = stocksParsed(h('input', { class: 'fld', type: 'text', 'data-field': 'tags', autocomplete: 'off' }), {
    read: () => (Array.isArray(cur().tags) ? cur().tags : []), parse: stockTagsOf, format: v => v.join(' '), check: () => null, save: v => save({ tags: v }) });
  tags.el.addEventListener('change', flush);

  // 予定：決算発表日・権利確定月（押し込み式。複数選べる）
  const earn = bindValue(h('input', { class: 'fld', type: 'date', 'data-field': 'earningsDate' }), () => cur().earningsDate || '');
  earn.addEventListener('change', () => {
    save({ earningsDate: /^\d{4}-\d{2}-\d{2}$/.test(earn.value) ? earn.value : '' });
    flush();
  });
  const months = h('div', { class: 'sk-months', 'data-field': 'rightsMonths', role: 'group', 'aria-label': '権利確定月' },
    Array.from({ length: 12 }, (_, i) => i + 1).map(m => h('button', { type: 'button', class: 'mbtn', 'data-month': m,
      'aria-pressed': String((cur().rightsMonths || []).includes(m)), onclick: e => {
        const now = new Set(cur().rightsMonths || []);
        if (now.has(m)) now.delete(m);
        else now.add(m);
        e.currentTarget.setAttribute('aria-pressed', String(now.has(m)));
        save({ rightsMonths: [...now].sort((a, b) => a - b) });
        flush();
      } }, `${m}月`)));

  const notes = h('div', { class: 'sk-notes', 'data-role': 'snotes' });
  const drawNotes = () => stocksDrawNotes(st, id, notes, drawNotes);

  const del = h('button', { type: 'button', class: 'btn del', 'data-role': 'stock-delete', onclick: () => {
    if (!window.confirm('この銘柄を削除する？（メモは残すが、どの画面にも出さない）')) return;
    ctx.edit('master.json', 'stocks', { ...uiClone(cur()), deleted: true }, `銘柄 ${cur().code} を削除`);
    flush();
    stocksDrawList(st);
    stocksClose(st);
  } }, 'この銘柄を削除');

  const ext = h('div', { class: 'sk-ext' }, kabutan, yahoo);

  // 「詳しく」：中の欄は閉じていても DOM に残す（hidden で隠すだけ）。打つたびに保存・計算の書き直しは開閉と関係なく同じ
  const more = h('div', { class: 'sk-more-body', 'data-role': 'stock-more-body', id: `sk-more-${id}`, hidden: !stockMoreOpen },
    h('section', { class: 'd-sec' },
      h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '優先度'), priority)),
    h('section', { class: 'd-sec' },
      h('h3', {}, '損切り・利確'),
      h('div', { class: 'd-grid' }, stop.wrap, take.wrap),
      costWrap),
    h('section', { class: 'd-sec' },
      field('狙う理由', reason),
      field('タグ（空白・読点・カンマで区切る）', tags.el)));
  const moreText = open => `${open ? '▾' : '▸'} 詳しく`;
  const moreBtn = h('button', { type: 'button', class: 'sk-more', 'data-role': 'stock-more', 'aria-expanded': String(stockMoreOpen),
    'aria-controls': `sk-more-${id}`, onclick: () => {
      stockMoreOpen = more.hidden;
      more.hidden = !stockMoreOpen;
      moreBtn.textContent = moreText(stockMoreOpen);
      moreBtn.setAttribute('aria-expanded', String(stockMoreOpen));
    } }, moreText(stockMoreOpen));

  const panel = h('div', { class: 'd-panel sk-detail', 'data-role': 'stock-detail', 'data-id': id },
    stocksHead(ctx, title, () => stocksClose(st)),
    ext,
    h('section', { class: 'd-sec' },
      h('div', { class: 'd-grid' }, codeF.wrap, nameF.wrap),
      h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '状態'), status)),
    h('section', { class: 'd-sec' },
      h('h3', {}, '価格'),
      h('div', { class: 'd-grid' }, low.wrap, high.wrap, rangeHint),
      h('div', { class: 'd-grid' }, price.wrap, field('株価を書いた日', pdate)),
      field('距離', dist)),
    h('section', { class: 'd-sec' },
      h('h3', {}, '予定'),
      field('次の決算発表日', earn),
      h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '権利確定月（月末の2営業日前が権利付最終日）'), months)),
    h('div', { class: 'sk-more-wrap' }, moreBtn, more),
    h('section', { class: 'd-sec' },
      h('h3', {}, 'メモ'),
      stocksNoteForm(st, id, cur, { price, syncAuto, drawNotes }),
      notes),
    h('div', { class: 'btns' }, del));
  syncAuto();
  drawNotes();
  return panel;
}

// メモの追加。本文は必須、株価は任意（読めなければエラーの色で足さない）
function stocksNoteForm(st, id, cur, { price, syncAuto, drawNotes }) {
  const { ctx } = st;
  const text = h('textarea', { class: 'fld', 'data-field': 'snote-text', rows: 3, 'aria-label': 'メモの本文' });
  const textHint = h('span', { class: 'hint' });
  const pIn = stocksPriceEl('snote-price');
  const pHint = h('span', { class: 'hint' });
  const pBad = () => {
    const v = parsePrice(pIn.value);
    const bad = typeof v === 'number' && Number.isNaN(v);
    pIn.classList.toggle('err', bad);
    pHint.className = bad ? 'hint err' : 'hint';
    pHint.textContent = bad ? '数で書く（例 2,500。小数は1桁まで）' : '';
    return bad;
  };
  pIn.addEventListener('input', pBad);
  text.addEventListener('input', () => {
    text.classList.remove('req');
    textHint.className = 'hint';
    textHint.textContent = '';
  });
  const add = () => {
    if (!text.value.trim()) {
      text.classList.add('req');
      textHint.className = 'hint req';
      textHint.textContent = '本文を入れる';
      text.focus();
      return;
    }
    if (pBad()) return;
    const p = parsePrice(pIn.value);
    const y = parseYmd(ctx.today).y;
    const s = cur();
    const note = { id: newId('sn'), stockId: id, date: ctx.today, text: text.value, price: p, createdAt: new Date().toISOString(), deleted: false };
    ctx.edit(`years/${y}.json`, 'stockNotes', note, `銘柄 ${s.code} のメモを追加`);
    // 株価を書いたメモの日付が、銘柄の株価を書いた日と同じか新しければ、銘柄の株価・日付も書き換える
    if (p !== null && (!s.priceDate || note.date >= s.priceDate)) {
      ctx.edit('master.json', 'stocks', { ...uiClone(s), price: p, priceDate: note.date }, `銘柄 ${s.code} を更新`);
      price.resync();   // 自分で変えた値なので、別の端末の変更として知らせない
    }
    ctx.sync.flush();
    text.value = '';
    pIn.value = '';
    syncAuto();
    drawNotes();
    stocksDrawList(st);
  };
  return h('div', { class: 'sk-note-form', 'data-role': 'snote-form' },
    field('本文', text, textHint),
    h('div', { class: 'sk-note-add' }, field('株価（任意・円）', pIn, pHint),
      h('button', { type: 'button', class: 'btn primary', 'data-role': 'snote-add', onclick: add }, 'メモを追加')));
}

// メモの一覧（新しい順）。編集は本文と株価をその場で直す（直した株価は銘柄の株価に映さない）
function stocksDrawNotes(st, id, box, redraw) {
  const { ctx } = st;
  clear(box);
  const list = stocksNoteListOf(ctx, id);
  if (!list.length) {
    box.appendChild(h('div', { class: 'hint' }, 'メモはまだ無い'));
    return;
  }
  const ty = parseYmd(ctx.today).y;
  for (const { year, note } of list) {
    const path = `years/${year}.json`;
    const cur = () => ((ctx.db.years[year] && ctx.db.years[year].stockNotes) || []).find(x => x.id === note.id) || note;
    const save = patch => ctx.edit(path, 'stockNotes', { ...uiClone(cur()), ...patch }, '銘柄のメモを更新');
    const date = note.date && note.date.startsWith(`${ty}-`) ? fmtMd(note.date) : String(note.date || '').replaceAll('-', '/');
    const head = h('div', { class: 'sk-note-head' }, h('span', { class: 'sk-note-date' }, date),
      note.price != null ? h('span', { class: 'sk-note-price' }, fmtYen(note.price)) : null);
    let body;
    if (stockEditNote === note.id) {
      const text = bindValue(h('textarea', { class: 'fld', 'data-field': 'text', rows: 3, 'aria-label': 'メモの本文' }), () => cur().text || '');
      text.addEventListener('input', () => save({ text: text.value }));
      text.addEventListener('change', () => ctx.sync.flush());
      const hint = h('span', { class: 'hint' });
      const p = stocksParsed(stocksPriceEl('price'), { read: () => cur().price ?? null, parse: parsePrice, format: fmtNum, hint,
        save: v => save({ price: v }) });
      p.el.addEventListener('change', () => ctx.sync.flush());
      body = [field('本文', text), field('株価（円）', p.el, hint),
        h('div', { class: 'btns' }, h('button', { type: 'button', class: 'btn small', 'data-role': 'snote-close', onclick: () => {
          stockEditNote = '';
          ctx.sync.flush();
          redraw();
        } }, '閉じる'))];
    } else {
      body = [h('div', { class: 'sk-note-text' }, note.text || ''),
        h('div', { class: 'btns' },
          h('button', { type: 'button', class: 'btn small', 'data-role': 'snote-edit', onclick: () => {
            stockEditNote = note.id;
            redraw();
            const art = [...box.querySelectorAll('[data-role="snote"]')].find(e => e.dataset.id === note.id);
            const ta = art && art.querySelector('textarea');
            if (ta) ta.focus();
          } }, '編集'),
          h('button', { type: 'button', class: 'btn small', 'data-role': 'snote-rule', onclick: () => stocksToRule(ctx, year, note) }, 'この経験をルールにする'),
          h('button', { type: 'button', class: 'btn small del', 'data-role': 'snote-delete', onclick: () => {
            if (!window.confirm('このメモを削除する？')) return;
            ctx.edit(path, 'stockNotes', { ...uiClone(cur()), deleted: true }, '銘柄のメモを削除');
            ctx.sync.flush();
            redraw();
          } }, '削除'))];
    }
    box.appendChild(h('article', { class: 'sk-note', 'data-role': 'snote', 'data-id': note.id, 'data-year': year }, head, body));
  }
}

const stocksNoteListOf = (ctx, id) => stockNotesOf(ctx.db, id);

// 「この経験をルールにする」：本文が空のルールにきっかけとしてメモをつなげ、ルールの編集を開く
function stocksToRule(ctx, year, note) {
  const rule = { id: newId('n'), kind: 'rule', text: '', reason: '', links: [{ year, stockNoteId: note.id }], createdAt: new Date().toISOString(), deleted: false };
  ctx.edit('master.json', 'notes', rule, 'ルールを追加');
  ctx.go(`#/notes/rule?edit=${encodeURIComponent(rule.id)}`);
}

// 銘柄の追加：コードと銘柄名だけ。同じコードの銘柄（削除していない物）があれば作らずにリンクを出す
function stocksAddForm(st) {
  const { ctx } = st;
  const code = h('input', { class: 'fld', type: 'text', 'data-field': 'code', autocomplete: 'off', inputmode: 'text', maxlength: 8 });
  const name = h('input', { class: 'fld', type: 'text', 'data-field': 'name', autocomplete: 'off' });
  const codeHint = h('span', { class: 'hint' });
  const nameHint = h('span', { class: 'hint' });
  const dup = h('div', { 'data-role': 'stock-dup' });
  const mark = (el, hint, kind, msg) => {
    el.classList.toggle('req', kind === 'req');
    el.classList.toggle('err', kind === 'err');
    hint.className = kind ? `hint ${kind}` : 'hint';
    hint.textContent = msg || '';
  };
  code.addEventListener('input', () => {
    mark(code, codeHint, '', '');
    clear(dup);
  });
  name.addEventListener('input', () => mark(name, nameHint, '', ''));
  const add = () => {
    clear(dup);
    const c = normCode(code.value);
    const n = name.value.trim();
    if (!code.value.trim()) mark(code, codeHint, 'req', 'コードを入れる');
    else if (!c) mark(code, codeHint, 'err', '4文字の英数字（例 9999・999A）');
    if (!n) mark(name, nameHint, 'req', '銘柄名を入れる');
    if (!c || !n) return;
    const same = stocksAlive(ctx).find(s => s.code === c);
    if (same) {
      dup.appendChild(h('div', { class: 'st warn' }, h('span', {}, '同じコードの銘柄がある'),
        h('a', { href: stockHash({ s: same.id }), 'data-role': 'dup-link' }, `${stockLabel(same)}を開く`)));
      return;
    }
    const s = { id: newId('s'), code: c, name: n, status: 'watch', priority: 2, rangeLow: null, rangeHigh: null, stopLoss: null, takeProfit: null,
      costPrice: null, price: null, priceDate: '', reason: '', tags: [], earningsDate: '', rightsMonths: [], createdAt: new Date().toISOString(), deleted: false };
    ctx.edit('master.json', 'stocks', s, `銘柄 ${c} を追加`);
    ctx.sync.flush();
    stocksDrawList(st);
    st.ctx.go(stockHash({ s: s.id }), { replace: true });
  };
  return h('div', { class: 'd-panel', 'data-role': 'stock-form' },
    stocksHead(ctx, '銘柄を追加', () => stocksClose(st)),
    h('section', { class: 'd-sec' },
      h('div', { class: 'd-grid sk-add-grid' }, field('証券コード', code, codeHint), field('銘柄名', name, nameHint)),
      dup),
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn primary', 'data-role': 'stock-save', onclick: add }, '追加'),
      h('button', { type: 'button', class: 'btn', onclick: () => stocksClose(st) }, 'やめる')));
}

// ---- ほかの画面とのつながり（ホーム・月）----
// 絞り込みを初めの形に戻す（ホームのタイルから開くとき。タイルの数と一覧の印の数をそろえる）
export function stockResetFilter() {
  stockFilter.status = 'active';
  stockFilter.tag = '';
  stockFilter.q = '';
}

// 価格帯に入った銘柄の数（ホームのタイル）
export function stockInCount(ctx) {
  return stocksAlive(ctx).filter(stockIsIn).length;
}

const STOCK_EV_NAME = { earnings: '決算', rights: '権利付最終日' };

// 期間 [from, to] の銘柄の予定を、イベントの項目と同じ形にする（イベントの並び placeYear には混ぜない）
// key は s:<銘柄id>:<種類>:<日付>、importance は銘柄の優先度、categoryId は無し（カテゴリで絞ると出ない）
export function stockEventItems(ctx, from, to) {
  return stockEvents(ctx.db, from, to, ctx.cal()).map(ev => {
    const p = parseYmd(ev.date);
    return { key: `s:${ev.stock.id}:${ev.kind}:${ev.date}`, stock: ev.stock, kind: ev.kind, year: p.y, month: p.m, week: weekOfDay(p.d),
      date: ev.date, dates: [ev.date], dateKind: 'fixed', period: null, template: null, entry: null,
      title: `${STOCK_EV_NAME[ev.kind]}：${stockLabel(ev.stock)}`, categoryId: null, importance: Number(ev.stock.priority) || 1,
      impact: '', dateText: '', memo: '' };
  });
}

// イベントの項目（月 → 週 → 日付 → 日付なし の並び）に、銘柄の予定を日付の位置で差し込む
// 同じ日はイベントの後ろ。日付の無いイベントより前
export function stockMergeItems(items, sitems) {
  const out = items.slice();
  for (const s of sitems) {
    let at = out.findIndex(i => !i.stock && (i.month > s.month || (i.month === s.month && (i.week > s.week
      || (i.week === s.week && (!i.date || i.date > s.date))))));
    if (at < 0) at = out.length;
    out.splice(at, 0, s);
  }
  return out;
}

// 銘柄の予定の印（イベントのチップと見分ける小さな折れ線）
export function stockEvIcon() {
  return icon('stock', 'ico sk-ev-ico');
}
