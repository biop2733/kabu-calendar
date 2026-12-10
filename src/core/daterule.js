// 日付の決め方（dateRule）。設計書 6.6
// kind: rule（規則）／scheduled（公表日程。guess は目安の規則）／period（時期だけ）
import { ymd, weekday, daysInMonth } from './util.js';

const SHIFTS = ['prev', 'next', 'none'];
const isInt = v => Number.isInteger(v);

// 規則 R のその月の日付（ずらす前）。営業日で数える形（lastBD・firstBD）は最初から営業日になる
function ruleDates(rule, y, m, cal) {
  const dim = daysInMonth(y, m);
  switch (rule.type) {
    case 'nthWeekday': {
      if (rule.n === -1) {
        const last = dim - (weekday(ymd(y, m, dim)) - rule.weekday + 7) % 7;
        return [ymd(y, m, last)];
      }
      const day = 1 + (rule.weekday - weekday(ymd(y, m, 1)) + 7) % 7 + 7 * (rule.n - 1);
      return day <= dim ? [ymd(y, m, day)] : [];   // 第n曜日がその月に無ければ空
    }
    case 'days':
      return rule.days.filter(x => x >= 1 && x <= dim).map(x => ymd(y, m, x));
    case 'lastBD':
      return [cal.addBD(cal.shift(ymd(y, m, dim), 'prev'), -(rule.back || 0))];
    case 'firstBD':
      return [cal.addBD(cal.shift(ymd(y, m, 1), 'next'), rule.forward || 0)];
    default:
      return [];
  }
}

// shift が効くのは nthWeekday と days だけ
function ruleToDates(rule, shift, y, m, cal) {
  const raw = ruleDates(rule, y, m, cal);
  const moved = rule.type === 'nthWeekday' || rule.type === 'days' ? raw.map(s => cal.shift(s, shift || 'none')) : raw;
  return [...new Set(moved)];
}

export function evalDateRule(dateRule, year, month, cal) {
  const none = { kind: 'none', dates: [], period: null };
  if (validateDateRule(dateRule) !== null) return none;
  if (dateRule.kind === 'rule') return { kind: 'fixed', dates: ruleToDates(dateRule.rule, dateRule.shift, year, month, cal), period: null };
  if (dateRule.kind === 'scheduled') {
    if (!dateRule.guess) return none;
    return { kind: 'guess', dates: ruleToDates(dateRule.guess, dateRule.shift, year, month, cal), period: null };
  }
  // period：月末で切る
  const dim = daysInMonth(year, month);
  const to = Math.min(dateRule.to, dim);
  return { kind: 'period', dates: [], period: { from: Math.min(dateRule.from, to), to } };
}

function validateRule(rule) {
  if (!rule || typeof rule !== 'object') return '規則（rule）が無い';
  switch (rule.type) {
    case 'nthWeekday':
      if (!(isInt(rule.n) && ((rule.n >= 1 && rule.n <= 5) || rule.n === -1))) return 'n は 1〜5 か -1（最終）';
      if (!(isInt(rule.weekday) && rule.weekday >= 0 && rule.weekday <= 6)) return 'weekday は 0（日）〜6（土）';
      return null;
    case 'days':
      if (!Array.isArray(rule.days) || rule.days.length === 0) return 'days に日を1つ以上入れる';
      if (!rule.days.every(x => isInt(x) && x >= 1 && x <= 31)) return 'days は 1〜31 の整数';
      return null;
    case 'lastBD':
      return isInt(rule.back) && rule.back >= 0 ? null : 'back は 0 以上の整数';
    case 'firstBD':
      return isInt(rule.forward) && rule.forward >= 0 ? null : 'forward は 0 以上の整数';
    default:
      return `規則の type が不正: ${rule.type}`;
  }
}

// 正しければ null、誤りなら理由
export function validateDateRule(dateRule) {
  if (!dateRule || typeof dateRule !== 'object') return '日付の決め方（dateRule）が無い';
  switch (dateRule.kind) {
    case 'rule': {
      const e = validateRule(dateRule.rule);
      if (e) return e;
      return SHIFTS.includes(dateRule.shift) ? null : 'shift は prev／next／none';
    }
    case 'scheduled': {
      if (dateRule.guess != null) {
        const e = validateRule(dateRule.guess);
        if (e) return `目安（guess）の${e}`;
      }
      return SHIFTS.includes(dateRule.shift) ? null : 'shift は prev／next／none';
    }
    case 'period':
      if (!(isInt(dateRule.from) && dateRule.from >= 1 && dateRule.from <= 31)) return 'from は 1〜31 の整数';
      if (!(isInt(dateRule.to) && dateRule.to >= 1 && dateRule.to <= 31)) return 'to は 1〜31 の整数';
      return dateRule.from <= dateRule.to ? null : 'from が to より大きい';
    default:
      return `kind が不正: ${dateRule.kind}`;
  }
}
