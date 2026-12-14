// 並べる位置と月の組み立て。設計書 6.3・6.4
// db = { master: MasterDoc, years: { [year]: YearDoc } }
import { parseYmd, weekOfDay, ymd, addDays, weekday, daysInMonth } from './util.js';
import { evalDateRule } from './daterule.js';

export function emptyMaster() {
  return { schema: 1, categories: [], templates: [], notes: [], holidayOverrides: [], stocks: [] };
}

export function emptyYear(year) {
  return { schema: 1, year, entries: [], reviews: [], stockNotes: [] };
}

// 削除印の無い物
export function alive(list) {
  return (list || []).filter(x => x && !x.deleted);
}

export function currentWeek(today) {
  const { y, m, d } = parseYmd(today);
  return { year: y, month: m, week: weekOfDay(d) };
}

// 12月第4週の次は翌年1月第1週
export function nextWeek({ year, month, week }) {
  if (week < 4) return { year, month, week: week + 1 };
  return month < 12 ? { year, month: month + 1, week: 1 } : { year: year + 1, month: 1, week: 1 };
}

// ホームの今週：today を含む日曜〜土曜（月・年をまたいでよい）。上の currentWeek（月の中の区切り）とは別
export function calWeek(today) {
  const from = addDays(today, -weekday(today));
  return { from, to: addDays(from, 6) };
}

// 次の7日（日曜〜土曜）
export function nextCalWeek({ from, to }) {
  return { from: addDays(from, 7), to: addDays(to, 7) };
}

const isAdhoc = e => e.templateId == null || e.templateId === '';

// 日付がその年の中にあれば日付から、無ければ（または年の外なら）持っている month・week から
function placeOf(year, date, month, week) {
  if (date && date.startsWith(`${year}-`)) {
    const p = parseYmd(date);
    return { month: p.m, week: weekOfDay(p.d) };
  }
  return { month, week };
}

function templateItem(year, t, entry, cal) {
  let date = null;
  let dates = [];
  let dateKind = 'none';
  let period = null;
  if (entry && entry.date) {
    date = entry.date;
    dates = [entry.date];
    dateKind = 'entered';
  } else {
    const r = evalDateRule(t.dateRule, year, t.month, cal);
    period = r.period;
    dates = r.dates;
    date = dates[0] || null;   // 複数の日付を持つ物は最初の日付で位置を決める
    dateKind = r.kind === 'period' ? 'period' : dates.length ? r.kind : 'none';
  }
  const pos = placeOf(year, date, t.month, t.week);
  return {
    key: `t:${t.id}`, year, month: pos.month, week: pos.week, date, dates, dateKind, period,
    template: t, entry: entry || null,
    title: entry && entry.title ? entry.title : t.title,   // 記録は作った時点の定例名を控える
    categoryId: t.categoryId, importance: t.importance, impact: t.impact, dateText: t.dateText,
    memo: entry ? entry.memo || '' : '',
  };
}

function adhocItem(year, e) {
  const date = e.date || null;
  const pos = placeOf(year, date, e.month, e.week);
  return {
    key: `a:${e.id}`, year, month: pos.month, week: pos.week, date, dates: date ? [date] : [],
    dateKind: date ? 'entered' : 'none', period: null, template: null, entry: e,
    title: e.title, categoryId: e.categoryId, importance: e.importance, impact: e.impact, dateText: e.dateText,
    memo: e.memo || '',
  };
}

// 月 → 週 → 日付（無い物は後ろ）→ 定例の order → 臨時は作った順（記録の並び順）
function compareItems(a, b, seq) {
  if (a.month !== b.month) return a.month - b.month;
  if (a.week !== b.week) return a.week - b.week;
  if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (!a.date !== !b.date) return a.date ? -1 : 1;
  if (!a.template !== !b.template) return a.template ? -1 : 1;
  if (a.template) {
    const d = (a.template.order ?? 0) - (b.template.order ?? 0);
    if (d) return d;
    return a.template.id < b.template.id ? -1 : a.template.id > b.template.id ? 1 : 0;
  }
  return seq.get(a.entry) - seq.get(b.entry);
}

// その年の全項目。定例は active か、その年に記録がある物
export function placeYear(db, year, cal) {
  const yd = db.years[year];
  const entries = alive(yd && yd.entries);
  const byTemplate = new Map();
  for (const e of entries) if (!isAdhoc(e) && !byTemplate.has(e.templateId)) byTemplate.set(e.templateId, e);
  const items = [];
  for (const t of alive(db.master.templates)) {
    const entry = byTemplate.get(t.id);
    if (t.active || entry) items.push(templateItem(year, t, entry, cal));
  }
  const seq = new Map();
  entries.filter(isAdhoc).forEach((e, i) => {
    seq.set(e, i);
    items.push(adhocItem(year, e));
  });
  return items.sort((a, b) => compareItems(a, b, seq));
}

export function monthItems(db, year, month, cal) {
  return placeYear(db, year, cal).filter(i => i.month === month);
}

export function weekItems(db, { year, month, week }, cal) {
  return monthItems(db, year, month, cal).filter(i => i.week === week);
}

// 区切りの週の日の範囲（1〜7／8〜14／15〜21／22〜月末）。読めない位置は null
function rangeWeekSpan(year, month, week) {
  const start = [1, 8, 15, 22][week - 1];
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || !start) return null;
  return [ymd(year, month, start), ymd(year, month, week < 4 ? start + 6 : daysInMonth(year, month))];
}

// 項目が from〜to（日付の文字列、両端を含む）にかかるか
function rangeHit(i, from, to) {
  const over = (a, b) => a <= to && b >= from;
  if (i.dateKind !== 'period' && i.dates.length) return i.dates.some(d => d >= from && d <= to);
  if (i.dateKind === 'period' && i.period) return over(ymd(i.year, i.month, i.period.from), ymd(i.year, i.month, i.period.to));
  const span = rangeWeekSpan(i.year, i.month, i.week);   // 日付も期間も無い物は、置いた週の区切りの範囲で見る
  return !!span && over(span[0], span[1]);
}

// from〜to にかかる項目（ホームの今週・来週）。年をまたぐときは両方の年から集め、古い年が先。並びは placeYear のまま
export function rangeItems(db, from, to, cal) {
  const y1 = parseYmd(from).y;
  const y2 = parseYmd(to).y;
  const seen = new Set();
  const out = [];
  for (const y of y1 === y2 ? [y1] : [y1, y2]) {
    for (const i of placeYear(db, y, cal)) {
      const id = `${i.year}:${i.key}`;
      if (seen.has(id) || !rangeHit(i, from, to)) continue;
      seen.add(id);
      out.push(i);
    }
  }
  return out;
}

const pastYears = (db, before) => Object.keys(db.years || {}).map(Number).filter(y => y < before).sort((a, b) => b - a);

// 去年の今ごろ：過去の同じ月・週で、メモのある物だけ。新しい年から max 年分
export function pastSameWeek(db, { year, month, week }, cal, max = 5) {
  const out = [];
  for (const y of pastYears(db, year)) {
    if (out.length >= max) break;
    const items = weekItems(db, { year: y, month, week }, cal).filter(i => i.memo.trim() !== '');
    if (items.length) out.push({ year: y, items });
  }
  return out;
}

// ある定例への過去のメモ（新しい年から）
export function pastMemos(db, templateId, beforeYear) {
  const out = [];
  for (const y of pastYears(db, beforeYear)) {
    const e = alive(db.years[y].entries).find(x => x.templateId === templateId);
    if (e && (e.memo || '').trim() !== '') out.push({ year: y, date: e.date || '', memo: e.memo });
  }
  return out;
}

// 定例への記録を作るか直す。id は e-<定例id>。updatedAt は付けない（同期側が付ける）
// 削除印付きの記録が残っていたら、それを新しく作り直す（同じ id を2件にしない）
export function upsertTemplateEntry(yearDoc, template, patch) {
  const id = `e-${template.id}`;
  const fresh = { templateId: template.id, date: '', title: template.title, memo: '', deleted: false };
  let e = yearDoc.entries.find(x => x.id === id);
  if (!e) {
    e = { id, ...fresh };
    yearDoc.entries.push(e);
  } else if (e.deleted) {
    Object.assign(e, fresh);
  }
  Object.assign(e, patch, { id, templateId: template.id });
  return e;
}

// 公表日程で active の定例のうち、その年の date が空の数
export function unscheduledCount(db, year) {
  const yd = db.years[year];
  const dated = new Set(alive(yd && yd.entries).filter(e => !isAdhoc(e) && e.date).map(e => e.templateId));
  return alive(db.master.templates)
    .filter(t => t.active && t.dateRule && t.dateRule.kind === 'scheduled' && !dated.has(t.id)).length;
}
