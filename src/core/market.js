// 東証の営業日。休業日は 土日・日本の祝日（振替休日・国民の休日を含む）・12/31〜1/3
import { addDays, weekday } from './util.js';
import { jpHolidays } from './holidays.js';

const YEAR_END = ['12-31', '01-01', '01-02', '01-03'];

export function makeCal(overrides) {
  const byYear = new Map();   // 年 → 祝日の Map（年ごとに1回だけ計算する）
  const holidaysOf = y => {
    if (!byYear.has(y)) byYear.set(y, jpHolidays(y, overrides || []));
    return byYear.get(y);
  };
  const holidayName = s => holidaysOf(Number(s.slice(0, 4))).get(s) ?? null;
  const closed = s => {
    const w = weekday(s);
    return w === 0 || w === 6 || YEAR_END.includes(s.slice(5)) || holidayName(s) !== null;
  };
  // その日が営業日ならそのまま。休業日なら前（prev）／次（next）の営業日。none はずらさない
  const shift = (s, dir) => {
    if (dir !== 'prev' && dir !== 'next') return s;
    const step = dir === 'prev' ? -1 : 1;
    let t = s;
    while (closed(t)) t = addDays(t, step);
    return t;
  };
  // 営業日で n 日進める（負なら戻る）
  const addBD = (s, n) => {
    const step = n < 0 ? -1 : 1;
    let t = s;
    for (let left = Math.abs(n); left > 0;) {
      t = addDays(t, step);
      if (!closed(t)) left--;
    }
    return t;
  };
  return { holidayName, closed, shift, addBD };
}
