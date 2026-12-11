// 書き出し（設計書 2 章 31）。JSON は削除印付きも含む全部、CSV は削除印付きを除いて Excel で読める形
// CSV：先頭に BOM、行の区切りは CRLF。カンマ・引用符・改行を含むセルは "…" で包み、" は "" にする（セルの中の改行は \n のまま）
import { ymd } from './util.js';
import { alive, placeYear } from './model.js';
import { stockLabel } from './stocks.js';

const CSV_BOM = '﻿';
const EX_KIND = { rule: 'ルール', proverb: '格言' };

const csvCell = v => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const csvText = (header, rows) => CSV_BOM + [header, ...rows].map(r => r.map(csvCell).join(',') + '\r\n').join('');
const exStars = n => (Number.isInteger(n) && n >= 1 && n <= 3 ? '★'.repeat(n) : '');
const exYears = db => Object.keys(db.years || {}).map(Number).sort((a, b) => a - b);
const exCatName = (db, id) => {
  const c = (db.master.categories || []).find(x => x.id === id);
  return c ? c.name : '';
};

export function exportJson(db) {
  return JSON.stringify({ master: db.master, years: db.years }, null, 2);
}

// 予定と記録：年ごとの記録（定例への記録・臨時）を年の順・月の並びで。記録の無い定例は年を空欄にして最後に
export function csvEvents(db, cal) {
  const rows = [];
  const recorded = new Set();
  for (const y of exYears(db)) {
    for (const it of placeYear(db, y, cal)) {
      if (!it.entry) continue;
      if (it.template) recorded.add(it.template.id);
      const entered = it.dateKind === 'entered';
      let guess = '';
      if (!entered && it.period) guess = `${ymd(y, it.month, it.period.from)}〜${ymd(y, it.month, it.period.to)}`;
      else if (!entered) guess = it.dates.join('・');
      rows.push([y, it.month, it.week, entered ? it.date : '', guess, it.template ? '定例' : '臨時',
        exCatName(db, it.categoryId), it.title, it.impact, exStars(it.importance), it.memo]);
    }
  }
  const rest = alive(db.master.templates).filter(t => !recorded.has(t.id))
    .sort((a, b) => a.month - b.month || a.week - b.week || (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const t of rest) rows.push(['', t.month, t.week, '', '', '定例', exCatName(db, t.categoryId), t.title, t.impact, exStars(t.importance), '']);
  return csvText(['年', '月', '週', '実日付', '目安日', '種別', 'カテゴリ', '内容', '影響', '重要度', 'メモ'], rows);
}

// きっかけ（記録へのリンク）→「2025年8月 名前」。銘柄のメモへのリンク（stockNoteId）→「名前（コード）のメモ 2026/12/9」
// 削除印付き・見つからない記録（銘柄のメモは銘柄の削除も）は出さない
function exLinkLabel(db, link) {
  if (link && link.stockNoteId) {
    const syd = db.years && db.years[link.year];
    const n = syd && alive(syd.stockNotes).find(x => x.id === link.stockNoteId);
    const s = n && alive(db.master.stocks).find(x => x.id === n.stockId);
    return s ? `${stockLabel(s)}のメモ ${String(n.date || '').split('-').map(Number).join('/')}` : null;
  }
  const yd = db.years && db.years[link.year];
  const e = yd && alive(yd.entries).find(x => x.id === link.entryId);
  if (!e) return null;
  const t = e.templateId ? (db.master.templates || []).find(x => x.id === e.templateId) : null;
  let month = e.month;
  if (e.date && e.date.startsWith(`${link.year}-`)) month = Number(e.date.slice(5, 7));
  else if (t) month = t.month;
  const name = e.title || (t ? t.title : '');
  return `${link.year}年${month}月 ${name}`;
}

export function csvNotes(db) {
  const notes = alive(db.master.notes).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const rows = notes.map(n => [EX_KIND[n.kind] || n.kind, n.text, n.reason,
    (n.links || []).map(l => exLinkLabel(db, l)).filter(Boolean).join(' / ')]);
  return csvText(['種別', '本文', '理由／出典', 'きっかけ'], rows);
}

// 年の総括は月 0
export function csvReviews(db) {
  const rows = [];
  for (const y of exYears(db)) {
    for (const rv of alive(db.years[y].reviews).slice().sort((a, b) => a.month - b.month)) rows.push([y, rv.month, rv.text]);
  }
  return csvText(['年', '月', '本文'], rows);
}

// 銘柄：削除していない物をコード順に。数は円のまま（カンマを付けない）、タグは空白区切り、権利確定月は「3月・9月」
const EX_STOCK_STATUS = { watch: '監視中', hold: '保有中', pass: '見送り' };
const exNum = v => (typeof v === 'number' && Number.isFinite(v) ? v : '');

export function csvStocks(db) {
  const stocks = alive(db.master.stocks).slice().sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const rows = stocks.map(s => [s.code, s.name, EX_STOCK_STATUS[s.status] || s.status, exStars(s.priority),
    exNum(s.rangeLow), exNum(s.rangeHigh), exNum(s.stopLoss), exNum(s.takeProfit), exNum(s.costPrice), exNum(s.price), s.priceDate || '',
    s.reason || '', (Array.isArray(s.tags) ? s.tags : []).join(' '), s.earningsDate || '',
    (Array.isArray(s.rightsMonths) ? s.rightsMonths : []).slice().sort((a, b) => a - b).map(m => `${m}月`).join('・')]);
  return csvText(['コード', '銘柄名', '状態', '優先度', '狙う価格帯の下限', '狙う価格帯の上限', '損切りの目安', '利確の目安', '取得単価', '株価',
    '株価を書いた日', '狙う理由', 'タグ', '次の決算発表日', '権利確定月'], rows);
}

// 銘柄のメモ：古い日付から（同じ日は作った順）。削除したメモと、削除した銘柄のメモは除く
export function csvStockNotes(db) {
  const byId = new Map(alive(db.master.stocks).map(s => [s.id, s]));
  const list = [];
  for (const y of exYears(db)) for (const n of alive(db.years[y].stockNotes)) if (byId.has(n.stockId)) list.push(n);
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const rows = list.map(n => {
    const s = byId.get(n.stockId);
    return [s.code, s.name, n.date || '', exNum(n.price), n.text || ''];
  });
  return csvText(['コード', '銘柄名', '日付', '株価', '本文'], rows);
}
