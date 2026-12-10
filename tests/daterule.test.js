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

// タスク9 の Python 側（tools/convert_xlsx.py の validate_date_rule）と同じ厳しさ
test('日付の決め方の検査（変換スクリプトと同じ決まり）', () => {
  const bad = dr => assert.equal(typeof validateDateRule(dr), 'string', JSON.stringify(dr));
  const ok = dr => assert.equal(validateDateRule(dr), null, JSON.stringify(dr));
  // 知らないキーは誤り（dateRule にも規則 R にも）
  bad({ kind: 'rule', rule: { type: 'nthWeekday', n: 2, weekday: 5 }, shift: 'prev', memo: 'x' });
  bad({ kind: 'rule', rule: { type: 'nthWeekday', n: 2, weekday: 5, back: 1 }, shift: 'prev' });
  bad({ kind: 'period', from: 1, to: 10, shift: 'none' });
  bad({ kind: 'scheduled', guess: { type: 'firstBD', forward: 0, n: 1 }, shift: 'none' });
  assert.match(validateDateRule({ kind: 'rule', rule: { type: 'lastBD', back: 2 }, shift: 'none', x: 1 }), /知らないキー/);
  // 項目が欠けたら誤り：shift は rule と scheduled で必須、scheduled の guess はキーが要る（null は可）
  bad({ kind: 'rule', rule: { type: 'lastBD', back: 2 } });
  bad({ kind: 'scheduled', guess: null });
  bad({ kind: 'scheduled', shift: 'none' });
  bad({ kind: 'rule', rule: { type: 'lastBD' }, shift: 'none' });
  bad({ kind: 'rule', rule: { type: 'nthWeekday', n: 2 }, shift: 'none' });
  bad({ kind: 'period', from: 1 });
  bad({ kind: 'rule', shift: 'none' });
  // days：重複は誤り、1〜31 の整数
  bad(R({ type: 'days', days: [8, 8] }));
  bad(R({ type: 'days', days: [0] }));
  bad(R({ type: 'days', days: [32] }));
  bad(R({ type: 'days', days: [1.5] }));
  bad(R({ type: 'days', days: 8 }));
  ok(R({ type: 'days', days: [8, 10] }));
  // back・forward は 0〜31
  ok(R({ type: 'lastBD', back: 0 })); ok(R({ type: 'lastBD', back: 31 }));
  bad(R({ type: 'lastBD', back: 32 })); bad(R({ type: 'lastBD', back: -1 }));
  ok(R({ type: 'firstBD', forward: 31 }));
  bad(R({ type: 'firstBD', forward: 32 }));
  bad({ kind: 'scheduled', guess: { type: 'lastBD', back: 40 }, shift: 'none' });
  // 型の誤り（真偽値は整数ではない・配列はオブジェクトではない）
  bad(R({ type: 'nthWeekday', n: true, weekday: 5 }));
  bad(R({ type: 'nthWeekday', n: 2, weekday: 7 }));
  bad([]);
  bad({ kind: 'rule', rule: [], shift: 'none' });
  bad({ kind: 'period', from: '1', to: 10 });
  bad({ kind: 'other' });
  // 通る物
  ok(R({ type: 'nthWeekday', n: -1, weekday: 0 }, 'next'));
  ok({ kind: 'scheduled', guess: { type: 'nthWeekday', n: 3, weekday: 3 }, shift: 'prev' });
  ok({ kind: 'period', from: 21, to: 31 });
  // 通らない物は日付を出さない
  assert.deepEqual(evalDateRule(R({ type: 'days', days: [8, 8] }), 2026, 7, cal), { kind: 'none', dates: [], period: null });
});
