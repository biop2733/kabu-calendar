// 銘柄の計算（銘柄管理の設計 §3・§4）。画面から切り離した純粋な関数だけを置く
// 銘柄は master.json の stocks、メモは years/<年>.json の stockNotes。株価は手で書く（自動では取らない）
import { parseYmd, ymd } from './util.js';
import { evalDateRule } from './daterule.js';
import { alive } from './model.js';

const SK_CODE = /^[0-9A-Z]{4}$/;
const SK_PRICE = /^\d{1,12}(?:\.\d?)?$/;   // 小数は1桁まで（打っている途中の「2500.」も読む）
// 権利付最終日＝その月の月末の2営業日前（既存の定例「権利付最終日」と同じ規則）
const SK_RIGHTS_RULE = { kind: 'rule', rule: { type: 'lastBD', back: 2 }, shift: 'none' };
const SK_ZONE_RANK = { in: 0, above: 1, below: 2, none: 3 };

const skNum = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const skUtc = s => {
  const { y, m, d } = parseYmd(s);
  return Date.UTC(y, m - 1, d);
};

// 証券コード：全角→半角、英字を大文字。4文字の英数字でなければ null
export function normCode(text) {
  const s = String(text ?? '').normalize('NFKC').trim().toUpperCase();
  return SK_CODE.test(s) ? s : null;
}

// 価格の入力 → 数値。空は null、読めない・0 以下・小数2桁以上は NaN（画面でエラーの色）
// 全角は NFKC で半角に、カンマ・空白・末尾の「円」は取り除く
export function parsePrice(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/[,\s]/g, '').replace(/円$/, '');
  if (s === '') return null;
  if (!SK_PRICE.test(s)) return NaN;
  const n = Number(s);
  return n > 0 ? n : NaN;
}

// 狙う価格帯の下限が上限より大きい（入力の誤り。画面ではエラーの色、計算では帯が無いものとして扱う）
export function stockRangeBad(stock) {
  const low = skNum(stock && stock.rangeLow);
  const high = skNum(stock && stock.rangeHigh);
  return low !== null && high !== null && low > high;
}

// 株価と狙う価格帯の関係。above：pct＝(株価−上限)÷株価×100（あと pct% 下がれば帯）、below：pct＝(下限−株価)÷下限×100
// 下限＞上限は none（帯の中に数えない）
export function stockZone(stock) {
  const price = skNum(stock && stock.price);
  const low = skNum(stock && stock.rangeLow);
  const high = skNum(stock && stock.rangeHigh);
  if (price === null || (low === null && high === null) || stockRangeBad(stock)) return { kind: 'none', pct: null };
  if (high !== null && price > high) return { kind: 'above', pct: ((price - high) / price) * 100 };
  if (low !== null && price < low) return { kind: 'below', pct: ((low - price) / low) * 100 };
  return { kind: 'in', pct: null };
}

// 保有中の損益。株価≦損切り なら stop、株価≧利確 なら take
export function holdState(stock) {
  const price = skNum(stock && stock.price);
  const cost = skNum(stock && stock.costPrice);
  const stop = skNum(stock && stock.stopLoss);
  const take = skNum(stock && stock.takeProfit);
  const pnlPct = price !== null && cost !== null && cost > 0 ? ((price - cost) / cost) * 100 : null;
  let hit = null;
  if (price !== null && stop !== null && price <= stop) hit = 'stop';
  else if (price !== null && take !== null && price >= take) hit = 'take';
  return { pnlPct, hit };
}

// 株価を書いてからの日数（書いた日が無ければ null）
export function priceAge(stock, today) {
  const d = stock && stock.priceDate;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return Math.round((skUtc(today) - skUtc(d)) / 86400000);
}

// 並び：見送りでない物 → 見送り。その中で 帯の中 → 上（距離の近い順）→ 下（距離の近い順）→ 帯か株価が無い物、
// 同じなら優先度の高い順 → コード順。today は今は使わない（呼び出しの形をそろえるため受け取る）
export function sortStocks(list, today) {
  void today;
  const keyed = (list || []).map(s => ({ s, z: stockZone(s) }));
  keyed.sort((a, b) => {
    const pa = a.s.status === 'pass' ? 1 : 0;
    const pb = b.s.status === 'pass' ? 1 : 0;
    if (pa !== pb) return pa - pb;
    const ra = SK_ZONE_RANK[a.z.kind];
    const rb = SK_ZONE_RANK[b.z.kind];
    if (ra !== rb) return ra - rb;
    if (a.z.pct !== null && b.z.pct !== null && a.z.pct !== b.z.pct) return a.z.pct - b.z.pct;
    const pr = (Number(b.s.priority) || 0) - (Number(a.s.priority) || 0);
    if (pr) return pr;
    const ca = String(a.s.code || '');
    const cb = String(b.s.code || '');
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
  return keyed.map(x => x.s);
}

// 見張っている銘柄（監視中・保有中、削除していない）
export function watchedStocks(db) {
  return alive(db && db.master && db.master.stocks).filter(s => s.status === 'watch' || s.status === 'hold');
}

// 期間 [from, to] の銘柄の予定（決算発表日・権利付最終日）。日付順 → 優先度の高い順 → コード順
export function stockEvents(db, from, to, cal) {
  const out = [];
  const y0 = parseYmd(from).y;
  const y1 = parseYmd(to).y;
  const inRange = d => d >= from && d <= to;
  for (const stock of watchedStocks(db)) {
    if (stock.earningsDate && inRange(stock.earningsDate)) out.push({ date: stock.earningsDate, kind: 'earnings', stock });
    const months = [...new Set((Array.isArray(stock.rightsMonths) ? stock.rightsMonths : []).filter(m => Number.isInteger(m) && m >= 1 && m <= 12))];
    for (let y = y0; y <= y1; y++) {
      for (const m of months) {
        if (ymd(y, m, 1) > to || ymd(y, m + 1, 0) < from) continue;
        const d = evalDateRule(SK_RIGHTS_RULE, y, m, cal).dates[0];
        if (d && inRange(d)) out.push({ date: d, kind: 'rights', stock });
      }
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
    || (Number(b.stock.priority) || 0) - (Number(a.stock.priority) || 0)
    || (a.stock.code < b.stock.code ? -1 : a.stock.code > b.stock.code ? 1 : 0)
    || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}

// その銘柄のメモを全部の年から。新しい日付順、同じ日は作った順の逆
export function stockNotesOf(db, stockId) {
  const out = [];
  for (const [y, doc] of Object.entries((db && db.years) || {})) {
    (doc && Array.isArray(doc.stockNotes) ? doc.stockNotes : []).forEach((note, i) => {
      if (note && !note.deleted && note.stockId === stockId) out.push({ year: Number(y), note, i });
    });
  }
  out.sort((a, b) => {
    const da = String(a.note.date || '');
    const dbb = String(b.note.date || '');
    if (da !== dbb) return da < dbb ? 1 : -1;
    const ca = String(a.note.createdAt || '');
    const cb = String(b.note.createdAt || '');
    if (ca !== cb) return ca < cb ? 1 : -1;
    return a.year !== b.year ? b.year - a.year : b.i - a.i;
  });
  return out.map(({ year, note }) => ({ year, note }));
}

// 3桁ごとにカンマ（小数1桁まで）。null は ''
export function fmtNum(n) {
  if (skNum(n) === null) return '';
  const [i, f] = String(Math.round(n * 10) / 10).split('.');
  const sign = i.startsWith('-') ? '-' : '';
  const body = sign ? i.slice(1) : i;
  return `${sign}${body.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
}

// 2500 → '2,500円'
export function fmtYen(n) {
  const s = fmtNum(n);
  return s ? `${s}円` : '';
}

// 4.059 → '4.1%'（-0.0% は 0.0% にする）
export function fmtPct(n) {
  if (skNum(n) === null) return '';
  const s = n.toFixed(1);
  return `${s === '-0.0' ? '0.0' : s}%`;
}

// 銘柄の見出し「見本：架空工業（9999）」
export function stockLabel(stock) {
  return `${stock && stock.name ? stock.name : ''}（${stock && stock.code ? stock.code : ''}）`;
}
