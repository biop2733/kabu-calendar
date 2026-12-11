// 2台の端末の変更の統合。設計書 7 章「統合の決まり」
// base＝前回読んだ（保存した）版、local＝手元、remote＝取り直した版。集合ごとに id で突き合わせる
// ・「変えた」＝base の同じ id の updatedAt と違う（base に無ければ新規＝変えた）
// ・片方だけが変えた → 変えた側／どちらも変えていない → remote
// ・両方が変えた → 項目ごとに見る。片方だけが変えた項目はその側、両方が変えた項目は updatedAt の新しい方
//   文章の項目は両方を残す（新しい方を本文、古い方を【別の端末の内容 …】に続けて末尾へ）。片方の文が空なら付け足さない
//   片方が削除・片方が編集 → 削除を取り消す。統合した記録の updatedAt は now（remote と同じ中身になったときは remote のまま）
import { fmtJst } from './util.js';

const MG_TEXT_FIELDS = { notes: ['text', 'reason'], entries: ['memo'], reviews: ['text'], stocks: ['reason'], stockNotes: ['text'] };
const mgClone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const mgSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mgStr = v => (v == null ? '' : String(v));

// 文章の項目。older は古い方の記録（見出しの時刻に使う）
function mgText(bv, lv, rv, localNewer, older) {
  const b = mgStr(bv), l = mgStr(lv), r = mgStr(rv);
  if (l === r || l === b) return { value: rv, merged: false };
  if (r === b) return { value: lv, merged: false };
  if (l === '') return { value: rv, merged: false };
  if (r === '') return { value: lv, merged: false };
  const [body, tail] = localNewer ? [l, r] : [r, l];
  return { value: `${body}\n\n【別の端末の内容 ${fmtJst(older.updatedAt)}】\n${tail}`, merged: true };
}

function mgRecord(b, l, r, coll, now) {
  const lChanged = !b || l.updatedAt !== b.updatedAt;
  const rChanged = !b || r.updatedAt !== b.updatedAt;
  if (!lChanged) return { rec: r, merged: false };
  if (!rChanged) return { rec: l, merged: false };
  const localNewer = mgStr(l.updatedAt) > mgStr(r.updatedAt);   // 同じ時刻なら remote を新しい方とみなす
  const older = localNewer ? r : l;
  const texts = MG_TEXT_FIELDS[coll] || [];
  const out = {};
  let merged = false;
  for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
    let v;
    if (k === 'id' || k === 'updatedAt') v = r[k];
    else if (k === 'deleted') v = Boolean(l.deleted && r.deleted);   // 片方が編集していれば削除を取り消す
    else if (texts.includes(k)) {
      const t = mgText(b ? b[k] : undefined, l[k], r[k], localNewer, older);
      v = t.value;
      merged = merged || t.merged;
    } else if (mgSame(l[k], r[k]) || (b && mgSame(l[k], b[k]))) v = r[k];
    else if (b && mgSame(r[k], b[k])) v = l[k];
    else v = localNewer ? l[k] : r[k];
    if (v !== undefined) out[k] = v;
  }
  if (mgSame(out, r)) return { rec: r, merged: false };
  out.updatedAt = now;
  return { rec: out, merged };
}

function mgList(bl, ll, rl, coll, now) {
  const byId = list => {
    const m = new Map();
    for (const x of Array.isArray(list) ? list : []) if (x && x.id != null && !m.has(x.id)) m.set(x.id, x);
    return m;
  };
  const bm = byId(bl);
  const lm = byId(ll);
  const seen = new Set();
  const list = [];
  let merged = false;
  // remote の並び → local にだけある物を local の並びで後ろへ
  for (const r of Array.isArray(rl) ? rl : []) {
    if (!r || r.id == null) { list.push(r); continue; }
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const l = lm.get(r.id);
    if (!l) { list.push(r); continue; }
    const m = mgRecord(bm.get(r.id), l, r, coll, now);
    merged = merged || m.merged;
    list.push(m.rec);
  }
  for (const l of lm.values()) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    list.push(l);
  }
  return { list, merged };
}

// Doc は MasterDoc か YearDoc。配列の項目は集合として統合し、それ以外（schema・year）は remote の値
export function mergeDocs(base, local, remote, now) {
  const b = mgClone(base) || {};
  const l = mgClone(local) || {};
  const r = mgClone(remote) || {};
  const doc = {};
  let textMerged = false;
  for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
    if (Array.isArray(r[k]) || Array.isArray(l[k])) {
      const m = mgList(b[k], l[k], r[k], k, now);
      doc[k] = m.list;
      textMerged = textMerged || m.merged;
    } else {
      doc[k] = k in r ? r[k] : l[k];
    }
  }
  return { doc, textMerged };
}
