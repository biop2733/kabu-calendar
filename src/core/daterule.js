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

// 検査はタスク9の変換スクリプト（tools/convert_xlsx.py の validate_date_rule）と同じ決まり
// ・知らないキー・欠けたキーは誤り（shift は rule と scheduled で必須。scheduled の guess はキーが要り、null は可）
// ・days は 1〜31 の整数で重複なし、back・forward は 0〜31 の整数
const R_FIELDS = { nthWeekday: ['n', 'weekday'], days: ['days'], lastBD: ['back'], firstBD: ['forward'] };
const BD_MAX = 31;   // lastBD.back・firstBD.forward の上限（1か月の日数を超えない）
const isPlainObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function keyErrors(obj, allowed, where) {
  const errs = [];
  const missing = allowed.filter(k => !Object.hasOwn(obj, k));
  const extra = Object.keys(obj).filter(k => !allowed.includes(k));
  if (missing.length) errs.push(`${where} に ${missing.join('・')} が無い`);
  if (extra.length) errs.push(`${where} に知らないキー ${extra.join('・')}`);
  return errs;
}

function ruleErrors(rule, where) {
  if (!isPlainObj(rule)) return [`${where}（規則）がオブジェクトでない`];
  const fields = Object.hasOwn(R_FIELDS, rule.type) ? R_FIELDS[rule.type] : null;
  if (!fields) return [`${where}.type が不正: ${rule.type}`];
  const errs = keyErrors(rule, ['type', ...fields], where);
  if (rule.type === 'nthWeekday') {
    if ('n' in rule && !(isInt(rule.n) && ((rule.n >= 1 && rule.n <= 5) || rule.n === -1))) errs.push(`${where}.n は 1〜5 か -1（最終）`);
    if ('weekday' in rule && !(isInt(rule.weekday) && rule.weekday >= 0 && rule.weekday <= 6)) errs.push(`${where}.weekday は 0（日）〜6（土）`);
  } else if (rule.type === 'days') {
    if ('days' in rule) {
      const ds = rule.days;
      if (!Array.isArray(ds) || ds.length === 0) errs.push(`${where}.days に日を1つ以上入れる`);
      else if (!ds.every(x => isInt(x) && x >= 1 && x <= 31)) errs.push(`${where}.days は 1〜31 の整数`);
      else if (new Set(ds).size !== ds.length) errs.push(`${where}.days に重複`);
    }
  } else {
    const f = fields[0];
    if (f in rule && !(isInt(rule[f]) && rule[f] >= 0 && rule[f] <= BD_MAX)) errs.push(`${where}.${f} は 0〜${BD_MAX} の整数`);
  }
  return errs;
}

const shiftErrors = dr => ('shift' in dr && !SHIFTS.includes(dr.shift) ? ['shift は prev／next／none'] : []);

function dateRuleErrors(dr) {
  if (!isPlainObj(dr)) return ['日付の決め方（dateRule）が無い'];
  switch (dr.kind) {
    case 'rule':
      return [...keyErrors(dr, ['kind', 'rule', 'shift'], 'dateRule'), ...('rule' in dr ? ruleErrors(dr.rule, 'rule') : []), ...shiftErrors(dr)];
    case 'scheduled':
      return [...keyErrors(dr, ['kind', 'guess', 'shift'], 'dateRule'), ...(dr.guess != null ? ruleErrors(dr.guess, '目安（guess）') : []), ...shiftErrors(dr)];
    case 'period': {
      const errs = keyErrors(dr, ['kind', 'from', 'to'], 'dateRule');
      let ok = true;
      for (const k of ['from', 'to']) {
        if (k in dr && !(isInt(dr[k]) && dr[k] >= 1 && dr[k] <= 31)) {
          errs.push(`${k} は 1〜31 の整数`);
          ok = false;
        }
      }
      if (ok && 'from' in dr && 'to' in dr && dr.from > dr.to) errs.push('from が to より大きい');
      return errs;
    }
    default:
      return [`kind が不正: ${dr.kind}`];
  }
}

// 正しければ null、誤りなら理由（複数あれば「／」でつなぐ）
export function validateDateRule(dateRule) {
  const errs = dateRuleErrors(dateRule);
  return errs.length ? errs.join('／') : null;
}
