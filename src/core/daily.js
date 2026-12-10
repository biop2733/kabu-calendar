// 今日の1件（ホームのルール・格言）。日が替わると次の1件になる
import { parseYmd } from './util.js';
import { alive } from './model.js';

// 削除印の無い物を createdAt 順（同じなら id 順）に並べ、(1970-01-01 からの日数 + offset) % 件数 番目
export function pickDaily(notes, today, offset = 0) {
  const list = alive(notes).slice().sort((a, b) =>
    (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!list.length) return null;
  const { y, m, d } = parseYmd(today);
  const days = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  const n = list.length;
  return list[(((days + offset) % n) + n) % n];
}
