// 月ページ（設計書 8.3・8.8・8.9）。#/month/<年>/<月>（詳細は ?d=<itemKey>、臨時の追加は ?add=<週>&date=<日付>）
// ・?w=<週>（ホームの「メモを書く」）：表示の好みにかかわらず週ごとの一覧で開き、その週へ送る。切り替えを押すと外れる
// ・上部：年・月・表示の切り替え（カレンダー／週ごとの一覧。kc.view に覚える）・絞り込み（重要度・カテゴリ）
// ・カレンダー：日曜始まり。PC はマスにイベント名（★★★は太字、入りきらない分は「他 n件」）、スマホは★★★の件数の印だけ
//   時期だけの物はカレンダーの上に帯、日付の無い物はカレンダーの下。日を押すとその日の一覧をカレンダーの下に出す
// ・週ごとの一覧：PC はエクセルの列の表、スマホはカード。各週に「臨時イベントを追加」
// ・詳細は PC は一覧の右、スマホは全画面（view-detail.js）。末尾に今月の振り返り（12月はその下に「年の総括を書く」→ #/reviews/<年>?m=0）
// ・上部の「年の振り返り」で、その年の総括と 12か月分を並べた画面（#/reviews/<年>）を開く
// ・?rv=1（検索の結果）：今月の振り返りの欄まで送り、フォーカスする（場所が替わって描いたときだけ）
// ・銘柄の予定（決算・権利付最終日）もカレンダーのマスと週ごとの一覧に重ねる（折れ線の印。カテゴリは「銘柄」、影響・メモは空）。
//   押すと銘柄の詳細。「他 n件」・★★★の印・重要度の絞り込みは銘柄の優先度で1件として数える。カテゴリで絞ると出ない
import { h, clear, fmtMd, stars, bindValue, icon } from './dom.js';
import { ymd, weekday, daysInMonth, weekOfDay, parseYmd } from '../core/util.js';
import { alive, monthItems, placeYear } from '../core/model.js';
import { renderDetail, renderAdhocForm } from './view-detail.js';
import { stockHash, stockEventItems, stockMergeItems, stockEvIcon } from './view-stocks.js';

// 絞り込みは開いているあいだだけ覚える（端末には残さない）
const monthFilter = { minImp: 1, categoryId: '' };
let monthState = null;
let monthPushed = false;   // 詳細・追加をこの画面から開いた（閉じるときは履歴を1つ戻す）

export function monthHash(y, m, p = {}) {
  const q = new URLSearchParams();
  if (p.d) q.set('d', p.d);
  if (p.add) q.set('add', String(p.add));
  if (p.date) q.set('date', p.date);
  if (p.w) q.set('w', String(p.w));
  if (p.rv) q.set('rv', '1');
  const s = q.toString();
  return `#/month/${y}/${m}${s ? `?${s}` : ''}`;
}

export function renderMonth(ctx, el, route) {
  const y = Number(route.parts[1]);
  const m = Number(route.parts[2]);
  const keep = monthState && monthState.y === y && monthState.m === m;
  if (!keep) monthPushed = false;
  const fw = Number(route.params.get('w'));
  const st = { ctx, el, y, m, route, selDay: keep ? monthState.selDay : null, focusWeek: Number.isInteger(fw) && fw >= 1 && fw <= 4 ? fw : 0 };
  monthState = st;
  ctx.setTitle(`${y}年${m}月`);
  st.body = h('div', { class: 'm-body', 'data-role': 'list' });
  st.side = h('div', { class: 'm-side' });
  st.lay = h('div', { class: 'm-lay' }, st.body, st.side);
  el.appendChild(monthHead(st));
  el.appendChild(st.lay);
  monthDrawBody(st);
  monthDrawSide(st);
  if (st.focusWeek) {
    const wk = st.body.querySelector(`[data-role="week"][data-week="${st.focusWeek}"]`);
    if (wk) {
      wk.classList.add('focus');
      wk.scrollIntoView({ block: 'start' });
    }
  }
  if (ctx.fresh !== false) monthFocusReview(st);
}

// ?rv=1 なら今月の振り返りの欄へ送ってフォーカスする（月ページを描いたときだけ。詳細を閉じて ?rv=1 に戻ったときは送らない）
function monthFocusReview(st) {
  if (!st.route.params.get('rv')) return;
  const ta = st.body.querySelector('[data-role="month-review"]');
  if (!ta) return;
  ta.scrollIntoView({ block: 'center' });
  ta.focus({ preventScroll: true });
}

// ?w= で開いたあいだは週ごとの一覧（kc.view は書き換えない）
const monthMode = st => (st.focusWeek ? 'list' : st.ctx.viewMode());

// 同じ年月の中で ?d= などが替わっただけなら、詳細だけを差し替える
export function updateMonth(ctx, el, route) {
  const st = monthState;
  if (!st || st.el !== el || st.y !== Number(route.parts[1]) || st.m !== Number(route.parts[2])) return false;
  st.route = route;
  if (!route.params.get('d') && !route.params.get('add')) monthPushed = false;
  monthDrawSide(st);
  monthMarkSelected(st);
  return true;
}

const monthCats = ctx => alive(ctx.db.master.categories).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

function monthHead(st) {
  const { ctx, y, m } = st;
  const ty = parseYmd(ctx.today).y;
  const years = [...new Set([...Object.keys(ctx.db.years).map(Number), ty, ty + 1, y])].filter(Number.isFinite).sort((a, b) => a - b);
  const yearSel = h('select', { class: 'fld', 'data-role': 'year', 'aria-label': '年', value: String(y),
    onchange: e => ctx.go(monthHash(Number(e.target.value), m)) }, years.map(v => h('option', { value: v }, `${v}年`)));
  const months = h('div', { class: 'm-months', 'data-role': 'months', role: 'group', 'aria-label': '月' },
    Array.from({ length: 12 }, (_, i) => h('button', { type: 'button', class: 'mbtn', 'data-month': i + 1, 'aria-pressed': String(i + 1 === m),
      onclick: () => ctx.go(monthHash(y, i + 1)) }, `${i + 1}月`)));
  const mode = monthMode(st);
  const toggle = h('div', { class: 'seg', 'data-role': 'view-toggle', role: 'group', 'aria-label': '表示' });
  for (const [v, label] of [['calendar', 'カレンダー'], ['list', '週ごとの一覧']]) {
    toggle.appendChild(h('button', { type: 'button', 'data-view': v, 'aria-pressed': String(mode === v), onclick: () => {
      if (st.focusWeek) {
        st.focusWeek = 0;
        const p = st.route.params;
        ctx.go(monthHash(y, m, { d: p.get('d'), add: p.get('add'), date: p.get('date') }), { replace: true });
      }
      ctx.setViewMode(v);
      for (const b of toggle.children) b.setAttribute('aria-pressed', String(b.dataset.view === v));
      monthDrawBody(st);
    } }, label));
  }
  const imp = h('select', { class: 'fld', 'data-role': 'filter-importance', 'aria-label': '重要度', value: String(monthFilter.minImp),
    onchange: e => {
      monthFilter.minImp = Number(e.target.value) || 1;
      monthDrawBody(st);
    } }, [['1', 'すべて'], ['2', '★★以上'], ['3', '★★★だけ']].map(([v, l]) => h('option', { value: v }, l)));
  const cats = monthCats(ctx);
  if (monthFilter.categoryId && !cats.some(c => c.id === monthFilter.categoryId)) monthFilter.categoryId = '';
  const cat = h('select', { class: 'fld', 'data-role': 'filter-category', 'aria-label': 'カテゴリ', value: monthFilter.categoryId,
    onchange: e => {
      monthFilter.categoryId = e.target.value;
      monthDrawBody(st);
    } }, h('option', { value: '' }, 'すべてのカテゴリ'), cats.map(c => h('option', { value: c.id }, c.name)));
  const review = h('a', { class: 'btn small m-yr', 'data-role': 'open-reviews', href: `#/reviews/${y}` }, icon('reviews'), '年の振り返り');
  return h('div', { class: 'm-head', 'data-role': 'month-head' }, yearSel, months, toggle, h('div', { class: 'm-filters' }, imp, cat), review);
}

function monthPass(i) {
  return (monthFilter.minImp <= 1 || (Number(i.importance) || 0) >= monthFilter.minImp)
    && (!monthFilter.categoryId || i.categoryId === monthFilter.categoryId);
}

function monthDrawBody(st) {
  const box = clear(st.body);
  const sitems = stockEventItems(st.ctx, ymd(st.y, st.m, 1), ymd(st.y, st.m, daysInMonth(st.y, st.m)));
  const items = stockMergeItems(monthItems(st.ctx.db, st.y, st.m, st.ctx.cal()), sitems).filter(monthPass);
  box.appendChild(monthMode(st) === 'list' ? monthList(st, items) : monthCalendar(st, items));
  box.appendChild(monthReview(st));
  monthMarkSelected(st);
}

function monthDrawSide(st) {
  const box = clear(st.side);
  const p = st.route.params;
  const d = p.get('d');
  const add = p.get('add');
  st.lay.classList.toggle('has-side', !!(d || add));
  if (add) {
    box.appendChild(renderAdhocForm(st.ctx, { year: st.y, month: st.m, week: Number(add) || 1, date: p.get('date') || '',
      onDone: () => {
        monthDrawBody(st);
        monthClose(st);
      },
      onCancel: () => monthClose(st) }));
    return;
  }
  if (!d) return;
  const all = placeYear(st.ctx.db, st.y, st.ctx.cal());
  const item = all.find(i => i.key === d);
  if (!item) {
    box.appendChild(h('div', { class: 'd-panel', 'data-role': 'detail' },
      h('div', { class: 'd-head' }, h('button', { type: 'button', class: 'btn small', 'data-role': 'back', onclick: () => monthClose(st) },
        st.ctx.isPc() ? '閉じる' : '戻る'), h('h2', {}, '見つからない'))));
    return;
  }
  box.appendChild(renderDetail(st.ctx, item, {
    onClose: () => monthClose(st),
    onChanged: (kind, hasMemo) => {
      if (kind === 'memo') monthSetMemoMark(st, item.key, hasMemo);
      else monthDrawBody(st);
    },
  }));
}

function monthOpen(st, params) {
  const open = !!(st.route.params.get('d') || st.route.params.get('add'));
  if (!open) monthPushed = true;
  st.ctx.go(monthHash(st.y, st.m, { ...params, w: st.focusWeek }), { replace: open });
}

function monthClose(st) {
  if (monthPushed) {
    monthPushed = false;
    history.back();
  } else {
    st.ctx.go(monthHash(st.y, st.m, { w: st.focusWeek }), { replace: true });
  }
}

function monthMarkSelected(st) {
  const d = st.route.params.get('d');
  for (const el of st.body.querySelectorAll('[data-key]')) el.classList.toggle('sel', !!d && el.dataset.key === d);
}

function monthSetMemoMark(st, key, has) {
  for (const el of st.body.querySelectorAll('[data-role="item"]')) {
    if (el.dataset.key !== key) continue;
    for (const mark of el.querySelectorAll('[data-role="memo-mark"]')) mark.textContent = has ? mark.dataset.on : '';
  }
}

// Enter・スペースで押せるようにする
const monthKeys = fn => e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

// 日付の見せ方：入力した日付・規則の日付・目安（点線）・時期・未定
function monthDateLabel(st, i) {
  const fmt = d => (d.startsWith(`${st.y}-`) ? fmtMd(d) : d.replaceAll('-', '/'));
  if (i.dateKind === 'period') return h('span', { class: 'dt' }, i.dateText || `${i.month}/${i.period.from}〜${i.month}/${i.period.to}`);
  if (!i.dates.length) return h('span', { class: 'dt none' }, i.dateText || '未定');
  return h('span', { class: i.dateKind === 'guess' ? 'dt guess' : 'dt', title: i.dateKind === 'guess' ? '目安の日付' : null }, i.dates.map(fmt).join('・'));
}

const monthIsAdhoc = i => !i.template && !i.stock;
const monthStockOpen = (st, i) => st.ctx.go(stockHash({ s: i.stock.id }));

function monthRow(st, i, cats) {
  if (i.stock) {
    const open = () => monthStockOpen(st, i);
    return h('tr', { class: `m-row imp${i.importance} stock`, 'data-role': 'item', 'data-key': i.key, tabindex: '0', onclick: open, onkeydown: monthKeys(open) },
      h('td', { class: 'm-c-date' }, monthDateLabel(st, i)), h('td', {}, '銘柄'), h('td', { class: 'm-c-title' }, stockEvIcon(), i.title),
      h('td', { class: 'm-c-impact' }), h('td', { class: 'm-c-imp' }, stars(i.importance)), h('td', { class: 'm-c-memo' }));
  }
  const cat = cats.get(i.categoryId);
  return h('tr', { class: `m-row imp${i.importance}`, 'data-role': 'item', 'data-key': i.key, tabindex: '0',
    onclick: () => monthOpen(st, { d: i.key }), onkeydown: monthKeys(() => monthOpen(st, { d: i.key })) },
    h('td', { class: 'm-c-date' }, monthDateLabel(st, i)),
    h('td', {}, cat || ''),
    h('td', { class: 'm-c-title' }, i.title, monthIsAdhoc(i) ? h('span', { class: 'm-tag' }, '臨時') : null),
    h('td', { class: 'm-c-impact' }, i.impact || ''),
    h('td', { class: 'm-c-imp' }, stars(i.importance)),
    h('td', { class: 'm-c-memo', 'data-role': 'memo-mark', 'data-on': 'あり' }, i.memo.trim() ? 'あり' : ''));
}

function monthCard(st, i, cats) {
  if (i.stock) {
    const open = () => monthStockOpen(st, i);
    return h('div', { class: `m-card imp${i.importance} stock`, 'data-role': 'item', 'data-key': i.key, role: 'button', tabindex: '0', onclick: open, onkeydown: monthKeys(open) },
      h('div', { class: 'm-card-1' }, monthDateLabel(st, i), h('span', { class: 'm-imp' }, stars(i.importance))),
      h('div', { class: 'm-card-2' }, stockEvIcon(), i.title),
      h('div', { class: 'm-card-3' }, h('span', {}, '銘柄')));
  }
  const cat = cats.get(i.categoryId);
  return h('div', { class: `m-card imp${i.importance}`, 'data-role': 'item', 'data-key': i.key, role: 'button', tabindex: '0',
    onclick: () => monthOpen(st, { d: i.key }), onkeydown: monthKeys(() => monthOpen(st, { d: i.key })) },
    h('div', { class: 'm-card-1' }, monthDateLabel(st, i), h('span', { class: 'm-imp' }, stars(i.importance))),
    h('div', { class: 'm-card-2' }, i.title, monthIsAdhoc(i) ? h('span', { class: 'm-tag' }, '臨時') : null),
    h('div', { class: 'm-card-3' }, h('span', {}, cat || ''),
      h('span', { class: 'm-memo', 'data-role': 'memo-mark', 'data-on': 'メモあり' }, i.memo.trim() ? 'メモあり' : '')));
}

function monthList(st, items) {
  const { ctx, y, m } = st;
  const pc = ctx.isPc();
  const cats = new Map(monthCats(ctx).map(c => [c.id, c.name]));
  const dim = daysInMonth(y, m);
  const ranges = [[1, 7], [8, 14], [15, 21], [22, dim]];
  return h('div', { class: 'm-weeks' }, [1, 2, 3, 4].map(w => {
    const list = items.filter(i => i.week === w);
    const [a, b] = ranges[w - 1];
    let body;
    if (!list.length) body = h('div', { class: 'hint' }, 'イベントなし');
    else if (pc) {
      body = h('table', { class: 'm-table' },
        h('colgroup', {}, h('col', { class: 'w-date' }), h('col', { class: 'w-cat' }), h('col'), h('col'), h('col', { class: 'w-imp' }), h('col', { class: 'w-memo' })),
        h('thead', {}, h('tr', {}, ['日付（目安）', 'カテゴリ', 'イベント・内容', '相場への影響・注目ポイント', '重要度', 'メモ'].map(t => h('th', {}, t)))),
        h('tbody', {}, list.map(i => monthRow(st, i, cats))));
    } else body = h('div', { class: 'm-cards' }, list.map(i => monthCard(st, i, cats)));
    return h('section', { class: 'card m-week', 'data-role': 'week', 'data-week': w },
      h('div', { class: 'm-week-head' }, h('h3', {}, `第${w}週`, h('span', { class: 'm-week-range' }, `${m}/${a}〜${m}/${b}`)),
        h('button', { type: 'button', class: 'btn small', 'data-role': 'add-adhoc', 'data-week': w, onclick: () => monthOpen(st, { add: w }) }, '臨時イベントを追加')),
      body);
  }));
}

function monthBand(st, i) {
  const dim = daysInMonth(st.y, st.m);
  const { from, to } = i.period;
  return h('button', { type: 'button', class: `m-band imp${i.importance}`, 'data-role': 'band', 'data-key': i.key, onclick: () => monthOpen(st, { d: i.key }) },
    h('span', { class: 'm-band-text' }, `${st.m}/${from}〜${st.m}/${to}　${i.title}　${stars(i.importance)}`),
    h('span', { class: 'm-band-track' }, h('span', { class: 'm-band-seg', style: { left: `${((from - 1) / dim) * 100}%`, width: `${((to - from + 1) / dim) * 100}%` } })));
}

function monthCalendar(st, items) {
  const { ctx, y, m } = st;
  const cal = ctx.cal();
  const pc = ctx.isPc();
  const prefix = `${y}-${String(m).padStart(2, '0')}-`;
  const byDate = new Map();
  for (const i of items) {
    for (const d of i.dates) {
      if (!d.startsWith(prefix)) continue;
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(i);
    }
  }
  const periods = items.filter(i => i.dateKind === 'period');
  const off = items.filter(i => i.dateKind !== 'period' && !i.dates.some(d => d.startsWith(prefix)));
  const grid = h('div', { class: 'm-cal', 'data-role': 'calendar' }, ['日', '月', '火', '水', '木', '金', '土'].map(w => h('div', { class: 'm-wd', 'data-role': 'wd' }, w)));
  const lead = weekday(ymd(y, m, 1));   // 日曜始まり：月初の曜日（0＝日）の数だけ空きマス
  for (let k = 0; k < lead; k++) grid.appendChild(h('div', { class: 'm-day pad' }));
  const dim = daysInMonth(y, m);
  for (let d = 1; d <= dim; d++) {
    const date = ymd(y, m, d);
    const evs = (byDate.get(date) || []).slice().sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0));
    const hol = cal.holidayName(date);
    const closed = cal.closed(date);
    const wd = weekday(date);
    const note = hol || (closed && wd !== 0 && wd !== 6 ? '休業日' : null);
    const cls = ['m-day', closed ? 'closed' : '', date === ctx.today ? 'today' : '', st.selDay === date ? 'sel-day' : ''].filter(Boolean).join(' ');
    const top3 = evs.filter(i => Number(i.importance) >= 3).length;
    const pick = () => monthSelectDay(st, date);
    grid.appendChild(h('div', { class: cls, 'data-role': 'day', 'data-date': date, role: 'button', tabindex: '0',
      'aria-label': `${fmtMd(date)}${note ? ` ${note}` : ''} イベント${evs.length}件`, onclick: pick, onkeydown: monthKeys(pick) },
      h('div', { class: 'm-dnum' }, h('span', { class: 'n' }, String(d)), pc && note ? h('span', { class: 'hol' }, note) : null),
      pc ? [evs.slice(0, 3).map(i => h('button', { type: 'button', class: `m-ev imp${i.importance}${i.dateKind === 'guess' ? ' guess' : ''}${i.stock ? ' stock' : ''}`,
        'data-role': 'cal-item', 'data-key': i.key, title: i.title, onclick: e => {
          e.stopPropagation();
          if (i.stock) monthStockOpen(st, i);
          else monthOpen(st, { d: i.key });
        } }, i.stock ? stockEvIcon() : null, i.title)),
      evs.length > 3 ? h('span', { class: 'm-more' }, `他 ${evs.length - 3}件`) : null]
        : top3 ? h('span', { class: 'm-mark', 'data-role': 'mark' }, top3 === 1 ? '★' : `★×${top3}`) : null));
  }
  const tail = (7 - ((lead + dim) % 7)) % 7;
  for (let k = 0; k < tail; k++) grid.appendChild(h('div', { class: 'm-day pad' }));

  const cats = new Map(monthCats(ctx).map(c => [c.id, c.name]));
  let dayList = null;
  if (st.selDay && st.selDay.startsWith(prefix)) {
    const evs = items.filter(i => i.dates.includes(st.selDay));
    dayList = h('section', { class: 'card m-daylist', 'data-role': 'day-list' },
      h('div', { class: 'm-week-head' }, h('h3', {}, `${fmtMd(st.selDay)} のイベント`),
        h('button', { type: 'button', class: 'btn small', 'data-role': 'add-adhoc', 'data-week': weekOfDay(parseYmd(st.selDay).d),
          onclick: () => monthOpen(st, { add: weekOfDay(parseYmd(st.selDay).d), date: st.selDay }) }, '臨時イベントを追加')),
      evs.length ? h('div', { class: 'm-cards' }, evs.map(i => monthCard(st, i, cats))) : h('div', { class: 'hint' }, 'イベントなし'));
  }
  return h('div', { class: 'm-calwrap' },
    periods.length ? h('div', { class: 'm-bands', 'data-role': 'bands' }, periods.map(i => monthBand(st, i))) : null,
    grid,
    h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'lg-guess' }), '目安の日付'), h('span', {}, h('i', { class: 'lg-closed' }), '休業日'),
      h('span', {}, stockEvIcon(), '銘柄の予定（決算・権利付最終日）')),
    off.length ? h('div', { class: 'm-undated', 'data-role': 'undated' }, h('span', { class: 'm-undated-cap' }, '日付が決まっていない'),
      off.map(i => h('button', { type: 'button', class: `m-chip imp${i.importance}`, 'data-role': 'undated-item', 'data-key': i.key,
        onclick: () => monthOpen(st, { d: i.key }) }, `${i.dateText ? `${i.dateText} ` : ''}${i.title}`))) : null,
    dayList);
}

function monthSelectDay(st, date) {
  st.selDay = st.selDay === date ? null : date;
  monthDrawBody(st);
  const list = st.body.querySelector('[data-role="day-list"]');
  if (list && !st.ctx.isPc()) list.scrollIntoView({ block: 'nearest' });
}

function monthReview(st) {
  const { ctx, y, m } = st;
  const id = `rv-${String(m).padStart(2, '0')}`;
  const ta = bindValue(h('textarea', { class: 'fld', 'data-role': 'month-review', rows: 4, 'aria-label': '今月の振り返り' }), () => {
    const yd = ctx.db.years[y];
    const cur = yd ? alive(yd.reviews).find(r => r.id === id) : null;
    return cur ? cur.text || '' : '';
  });
  ta.addEventListener('input', () => ctx.edit(`years/${y}.json`, 'reviews', { id, month: m, text: ta.value, deleted: false }, `${y}年${m}月 振り返りを更新`));
  ta.addEventListener('change', () => ctx.sync.flush());
  return h('section', { class: 'card m-review' }, h('h3', {}, '今月の振り返り'), ta,
    m === 12 ? h('div', { class: 'btns' }, h('a', { class: 'btn', 'data-role': 'year-summary', href: `#/reviews/${y}?m=0` }, '年の総括を書く', icon('arrow'))) : null);
}
