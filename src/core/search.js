// 検索（設計書 8.6）。NFKC＋小文字にそろえて部分一致。空白で区切った語をすべて含む物だけ
// 並び：定例（月・週・order）→ 年の新しい順に 記録・臨時（月の並び）→ 振り返り（月順）→ ルール・格言（createdAt 順）
//       → 銘柄（コード順）→ 銘柄のメモ（新しい順）。種類「銘柄」（type: 'stock'）は銘柄とそのメモの両方。重要度は銘柄の優先度で見る
import { alive, placeYear } from './model.js';
import { stockLabel } from './stocks.js';

const srNorm = s => String(s ?? '').normalize('NFKC').toLowerCase();
const SR_SNIPPET_LEN = 80;

// 最初に当たった項目から、当たった所の前後を1行で切り出す（改行は空白にする）
function srSnippet(fields, terms) {
  for (const f of fields) {
    const flat = String(f ?? '').replace(/\s+/g, ' ').trim();
    if (!flat) continue;
    const norm = srNorm(flat);
    const at = Math.min(...terms.map(t => norm.indexOf(t)).filter(i => i >= 0));
    if (!Number.isFinite(at)) continue;
    const start = Math.max(0, Math.min(at - 20, flat.length - SR_SNIPPET_LEN));
    const body = flat.slice(start, start + SR_SNIPPET_LEN);
    return (start > 0 ? '…' : '') + body + (start + SR_SNIPPET_LEN < flat.length ? '…' : '');
  }
  return '';
}

const srHit = (fields, terms) => {
  const hay = srNorm(fields.map(f => f ?? '').join('\n'));
  return terms.every(t => hay.includes(t));
};

// filters = { year?, minImportance?, categoryId?, type? }
// 結果：{ type, year, month, title, snippet, itemKey, noteId, stockId, stockNoteId }
export function searchAll(db, query, filters = {}, cal) {
  const terms = srNorm(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const f = filters || {};
  const out = [];
  const add = (r, fields, importance, categoryId) => {
    if (f.type && r.type !== f.type && !(f.type === 'stock' && r.type === 'stockNote')) return;
    if (f.year != null && r.year !== f.year) return;
    if (f.minImportance != null && !(importance >= f.minImportance)) return;
    if (f.categoryId != null && categoryId !== f.categoryId) return;
    if (!srHit(fields, terms)) return;
    out.push({ type: r.type, year: r.year, month: r.month, title: r.title, snippet: srSnippet(fields, terms),
      itemKey: r.itemKey ?? null, noteId: r.noteId ?? null, stockId: r.stockId ?? null, stockNoteId: r.stockNoteId ?? null });
  };

  const templates = alive(db.master.templates).slice()
    .sort((a, b) => a.month - b.month || a.week - b.week || (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const t of templates) {
    add({ type: 'template', year: null, month: t.month, title: t.title, itemKey: `t:${t.id}` },
      [t.title, t.impact, t.dateText], t.importance, t.categoryId);
  }

  const years = Object.keys(db.years || {}).map(Number).filter(y => f.year == null || y === f.year).sort((a, b) => b - a);
  for (const y of years) {
    for (const it of placeYear(db, y, cal)) {
      if (!it.entry) continue;
      if (it.template) {
        add({ type: 'entry', year: y, month: it.month, title: it.title, itemKey: it.key }, [it.memo, it.title], it.importance, it.categoryId);
      } else {
        add({ type: 'adhoc', year: y, month: it.month, title: it.title, itemKey: it.key },
          [it.memo, it.title, it.impact, it.dateText], it.importance, it.categoryId);
      }
    }
    const reviews = alive(db.years[y].reviews).slice().sort((a, b) => a.month - b.month);
    for (const rv of reviews) {
      const title = rv.month ? `${y}年${rv.month}月の振り返り` : `${y}年の総括`;
      add({ type: 'review', year: y, month: rv.month, title }, [rv.text], null, null);
    }
  }

  const notes = alive(db.master.notes).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  for (const n of notes) {
    add({ type: 'note', year: null, month: null, title: String(n.text ?? '').split('\n')[0], noteId: n.id }, [n.text, n.reason], null, null);
  }

  // 銘柄（削除していない物。見送りも出す）と、そのメモ（削除した銘柄のメモは出さない）
  const stocks = alive(db.master.stocks).slice().sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const byId = new Map(stocks.map(s => [s.id, s]));
  for (const s of stocks) {
    add({ type: 'stock', year: null, month: null, title: stockLabel(s), stockId: s.id },
      [s.code, s.name, s.reason, (Array.isArray(s.tags) ? s.tags : []).join(' ')], Number(s.priority) || null, null);
  }
  const snotes = [];
  for (const y of years) {
    for (const n of alive(db.years[y].stockNotes)) if (byId.has(n.stockId)) snotes.push({ y, n });
  }
  snotes.sort((a, b) => (a.n.date < b.n.date ? 1 : a.n.date > b.n.date ? -1 : 0) || (a.n.createdAt < b.n.createdAt ? 1 : a.n.createdAt > b.n.createdAt ? -1 : 0));
  for (const { y, n } of snotes) {
    const s = byId.get(n.stockId);
    const month = /^\d{4}-\d{2}-\d{2}$/.test(n.date || '') ? Number(n.date.slice(5, 7)) : null;
    const day = month ? `${month}/${Number(n.date.slice(8, 10))}` : '';
    add({ type: 'stockNote', year: y, month, title: `${stockLabel(s)}のメモ ${day}`.trim(), stockId: s.id, stockNoteId: n.id },
      [n.text], Number(s.priority) || null, null);
  }
  return out;
}
