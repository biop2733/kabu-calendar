import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCal } from '../src/core/market.js';
import { evalDateRule, validateDateRule } from '../src/core/daterule.js';

const cal = makeCal([]);
const R = (rule, shift = 'none') => ({ kind: 'rule', rule, shift });
const d = (dr, y, m, c = cal) => evalDateRule(dr, y, m, c).dates;

test('規則で日付を出す', () => {
  assert.deepEqual(d(R({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'), 2026, 3), ['2026-03-13']);   // SQ
  assert.deepEqual(d(R({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'), 2026, 12), ['2026-12-11']);
  assert.deepEqual(d(R({ type: 'lastBD', back: 2 }), 2026, 3), ['2026-03-27']);                        // 権利付最終日
  assert.deepEqual(d(R({ type: 'lastBD', back: 1 }), 2026, 3), ['2026-03-30']);                        // 権利落ち日
  assert.deepEqual(d(R({ type: 'days', days: [4] }, 'next'), 2027, 1), ['2027-01-04']);                 // 大発会
  assert.deepEqual(d(R({ type: 'days', days: [30] }, 'prev'), 2026, 12), ['2026-12-30']);               // 大納会
  assert.deepEqual(d(R({ type: 'days', days: [8, 10] }), 2026, 7), ['2026-07-08', '2026-07-10']);       // ETF分配金
  assert.deepEqual(d(R({ type: 'nthWeekday', n: 4, weekday: 4 }), 2026, 11), ['2026-11-26']);           // 感謝祭
  assert.deepEqual(d(R({ type: 'nthWeekday', n: -1, weekday: 5 }), 2026, 7), ['2026-07-31']);
  assert.deepEqual(d(R({ type: 'firstBD', forward: 0 }), 2027, 1), ['2027-01-04']);
  const r = evalDateRule(R({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'), 2026, 3, cal);
  assert.equal(r.kind, 'fixed');
  assert.equal(r.period, null);
});

test('祝日の手直しでずれる・その月に無い第n曜日', () => {
  const hol = makeCal([{ date: '2026-03-13', name: '試験', action: 'add', deleted: false }]);
  assert.deepEqual(d(R({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'), 2026, 3, hol), ['2026-03-12']);
  assert.deepEqual(d(R({ type: 'nthWeekday', n: 5, weekday: 5 }), 2026, 2), []);   // 2026年2月に第5金曜は無い
});

test('公表日程と時期だけ', () => {
  assert.deepEqual(evalDateRule({ kind: 'scheduled', guess: { type: 'nthWeekday', n: 1, weekday: 5 }, shift: 'none' }, 2026, 3, cal),
    { kind: 'guess', dates: ['2026-03-06'], period: null });
  assert.deepEqual(evalDateRule({ kind: 'scheduled', guess: null, shift: 'none' }, 2026, 3, cal), { kind: 'none', dates: [], period: null });
  assert.deepEqual(evalDateRule({ kind: 'period', from: 21, to: 31 }, 2026, 2, cal), { kind: 'period', dates: [], period: { from: 21, to: 28 } });
});

test('日付の決め方の検査', () => {
  assert.equal(validateDateRule(R({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev')), null);
  assert.match(validateDateRule({ kind: 'rule', rule: { type: 'foo' }, shift: 'none' }), /type/);
  assert.match(validateDateRule({ kind: 'period', from: 20, to: 10 }), /from/);
  assert.equal(validateDateRule({ kind: 'scheduled', guess: null, shift: 'none' }), null);
  assert.equal(validateDateRule({ kind: 'period', from: 1, to: 10 }), null);
  assert.equal(typeof validateDateRule(null), 'string');
  assert.equal(typeof validateDateRule(R({ type: 'nthWeekday', n: 6, weekday: 5 })), 'string');
  assert.equal(typeof validateDateRule(R({ type: 'days', days: [] })), 'string');
  assert.equal(typeof validateDateRule(R({ type: 'lastBD', back: 2 }, 'later')), 'string');
});
