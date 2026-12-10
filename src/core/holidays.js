// 日本の祝日（現行の祝日法。2020年以降の日付を前提にする）
// 外部のデータは読まない。法改正・臨時の祝日は overrides（master.json の holidayOverrides）で手直しする
import { ymd, addDays, weekday } from './util.js';

// その月の第n月曜
function nthMonday(y, m, n) {
  const first = (1 - weekday(ymd(y, m, 1)) + 7) % 7 + 1;
  return ymd(y, m, first + 7 * (n - 1));
}

// 春分日・秋分日（1980〜2099年に当てはまる式）
function equinoxDay(y, base) {
  return Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
}

// 日付 → 祝日名（日付の昇順）
export function jpHolidays(year, overrides = []) {
  const y = year;
  const base = [
    [ymd(y, 1, 1), '元日'],
    [nthMonday(y, 1, 2), '成人の日'],
    [ymd(y, 2, 11), '建国記念の日'],
    [ymd(y, 2, 23), '天皇誕生日'],
    [ymd(y, 3, equinoxDay(y, 20.8431)), '春分の日'],
    [ymd(y, 4, 29), '昭和の日'],
    [ymd(y, 5, 3), '憲法記念日'],
    [ymd(y, 5, 4), 'みどりの日'],
    [ymd(y, 5, 5), 'こどもの日'],
    [nthMonday(y, 7, 3), '海の日'],
    [ymd(y, 8, 11), '山の日'],
    [nthMonday(y, 9, 3), '敬老の日'],
    [ymd(y, 9, equinoxDay(y, 23.2488)), '秋分の日'],
    [nthMonday(y, 10, 2), 'スポーツの日'],
    [ymd(y, 11, 3), '文化の日'],
    [ymd(y, 11, 23), '勤労感謝の日'],
  ];
  const shuku = new Map(base);           // 国民の祝日
  const all = new Map(base);
  // 振替休日：日曜の祝日の後で、最初の祝日でない日
  for (const [d] of base) {
    if (weekday(d) !== 0) continue;
    let s = addDays(d, 1);
    while (shuku.has(s)) s = addDays(s, 1);
    all.set(s, '振替休日');
  }
  // 国民の休日：前後の日が祝日で、自身は祝日でない日
  for (const [d] of base) {
    const mid = addDays(d, 1);
    if (!all.has(mid) && shuku.has(addDays(d, 2))) all.set(mid, '国民の休日');
  }
  // 手直しは最後に当てる。削除印付き・別の年の物は効かない
  for (const o of overrides || []) {
    if (!o || o.deleted || typeof o.date !== 'string' || !o.date.startsWith(`${y}-`)) continue;
    if (o.action === 'add') all.set(o.date, o.name || '休日');
    else if (o.action === 'remove') all.delete(o.date);
  }
  return new Map([...all].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
