import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ymd, parseYmd, addDays, weekday, daysInMonth, jstToday, fmtJst, newId, weekOfDay } from '../src/core/util.js';
import { jpHolidays } from '../src/core/holidays.js';
import { makeCal } from '../src/core/market.js';

test('日本の祝日（内閣府の一覧と同じ）', () => {
  const k = y => [...jpHolidays(y).keys()];
  assert.deepEqual(k(2026), ['2026-01-01','2026-01-12','2026-02-11','2026-02-23','2026-03-20','2026-04-29','2026-05-03','2026-05-04','2026-05-05','2026-05-06','2026-07-20','2026-08-11','2026-09-21','2026-09-22','2026-09-23','2026-10-12','2026-11-03','2026-11-23']);
  assert.deepEqual(k(2027), ['2027-01-01','2027-01-11','2027-02-11','2027-02-23','2027-03-21','2027-03-22','2027-04-29','2027-05-03','2027-05-04','2027-05-05','2027-07-19','2027-08-11','2027-09-20','2027-09-23','2027-10-11','2027-11-03','2027-11-23']);
  assert.equal(jpHolidays(2026).get('2026-05-06'), '振替休日');
  assert.equal(jpHolidays(2026).get('2026-09-22'), '国民の休日');
});

test('祝日の手直し（overrides）', () => {
  assert.ok(jpHolidays(2026, [{ date: '2026-12-28', name: '臨時', action: 'add', deleted: false }]).has('2026-12-28'));
  assert.ok(!jpHolidays(2026, [{ date: '2026-11-03', name: '', action: 'remove', deleted: false }]).has('2026-11-03'));
  assert.ok(jpHolidays(2026, [{ date: '2026-11-03', name: '', action: 'remove', deleted: true }]).has('2026-11-03'));  // 削除印付きは効かない
  // 足した日も日付の昇順に並ぶ
  const keys = [...jpHolidays(2026, [{ date: '2026-06-15', name: '臨時', action: 'add', deleted: false }]).keys()];
  assert.deepEqual(keys, [...keys].sort());
});

test('東証の休業日と営業日の計算', () => {
  const cal = makeCal([]);
  assert.equal(cal.closed('2026-12-31'), true);
  assert.equal(cal.closed('2026-01-02'), true);   // 平日だが 1/2
  assert.equal(cal.closed('2026-12-30'), false);
  assert.equal(cal.shift('2026-05-03', 'prev'), '2026-05-01');
  assert.equal(cal.shift('2026-05-03', 'next'), '2026-05-07');
  assert.equal(cal.addBD('2026-03-31', -2), '2026-03-27');
  assert.equal(cal.addBD('2026-12-30', 1), '2027-01-04');   // 年をまたぐ
  assert.equal(cal.holidayName('2026-05-06'), '振替休日');
  assert.equal(cal.holidayName('2026-05-07'), null);
  assert.equal(cal.shift('2026-05-03', 'none'), '2026-05-03');
  assert.equal(cal.shift('2026-05-07', 'prev'), '2026-05-07');   // 営業日ならそのまま
});

test('日付の土台', () => {
  assert.equal(jstToday(new Date('2026-12-10T14:59:59Z')), '2026-12-10');
  assert.equal(jstToday(new Date('2026-12-10T15:00:00Z')), '2026-12-11');
  assert.deepEqual([7, 8, 14, 15, 21, 22, 31].map(weekOfDay), [1, 2, 2, 3, 3, 4, 4]);
  assert.equal(fmtJst('2026-12-10T12:00:00.000Z'), '2026-12-10 21:00');
  assert.equal(ymd(2026, 3, 5), '2026-03-05');
  assert.deepEqual(parseYmd('2026-03-05'), { y: 2026, m: 3, d: 5 });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(weekday('2026-12-10'), 4);   // 木
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(newId('a', new Date(36 ** 8), () => 0.5), 'a-100000000-i000');
  assert.match(newId('t'), /^t-[0-9a-z]+-[0-9a-z]{4}$/);
});
