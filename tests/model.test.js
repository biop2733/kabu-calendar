import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCal } from '../src/core/market.js';
import {
  emptyMaster, emptyYear, alive, currentWeek, nextWeek, placeYear, monthItems, weekItems,
  pastSameWeek, pastMemos, upsertTemplateEntry, unscheduledCount,
} from '../src/core/model.js';
import { sampleDb, memoryStorage, SQ_TITLE } from './fixtures.js';

const cal = makeCal(sampleDb().master.holidayOverrides);
const byKey = (items, key) => items.find(i => i.key === key);
const T_OLD = '2026-01-01T00:00:00.000Z';

test('今週・来週', () => {
  assert.deepEqual(currentWeek('2026-12-10'), { year: 2026, month: 12, week: 2 });
  assert.deepEqual(currentWeek('2026-12-22'), { year: 2026, month: 12, week: 4 });
  assert.deepEqual(nextWeek({ year: 2026, month: 3, week: 2 }), { year: 2026, month: 3, week: 3 });
  assert.deepEqual(nextWeek({ year: 2026, month: 3, week: 4 }), { year: 2026, month: 4, week: 1 });
  assert.deepEqual(nextWeek({ year: 2026, month: 12, week: 4 }), { year: 2027, month: 1, week: 1 });
});

test('月の組み立て（位置・日付の種類・並べ順）', () => {
  const db = sampleDb();
  const m3 = monthItems(db, 2026, 3, cal);
  const sq = byKey(m3, 't:t-03-2-01');
  assert.equal(sq.week, 2); assert.equal(sq.date, '2026-03-13'); assert.equal(sq.dateKind, 'fixed');
  assert.equal(sq.entry, null); assert.equal(sq.title, SQ_TITLE); assert.equal(sq.memo, '');
  const fomc = byKey(m3, 't:t-03-3-01');
  assert.equal(fomc.week, 3); assert.equal(fomc.date, '2026-03-18'); assert.equal(fomc.dateKind, 'entered');
  assert.equal(fomc.memo, '見本：据え置き。発表の翌日に反発');
  assert.equal(byKey(m3, 't:t-03-1-02'), undefined);                            // 廃止した定例は記録が無い年には出ない
  assert.ok(byKey(monthItems(db, 2025, 3, cal), 't:t-03-1-02'));                 // 記録のある年には出る
  assert.equal(byKey(m3, 'a:a-sample03-0003'), undefined);                       // 削除印付きの記録は出ない
  const undated = byKey(m3, 'a:a-sample02-0002');
  assert.equal(undated.week, 3); assert.equal(undated.date, null); assert.equal(undated.dateKind, 'none');
  // 週 → 日付（無い物は後ろ）→ 定例の order → 臨時
  assert.deepEqual(m3.map(i => i.key), ['t:t-03-2-01', 't:t-03-3-01', 'a:a-sample02-0002', 'a:a-sample01-0001', 't:t-03-4-01']);
  assert.ok(m3.every(i => i.year === 2026 && i.month === 3));
});

test('日付の種類：時期だけ・目安', () => {
  const db = sampleDb();
  const may = byKey(monthItems(db, 2026, 5, cal), 't:t-05-1-01');
  assert.equal(may.week, 1); assert.equal(may.date, null); assert.equal(may.dateKind, 'period');
  assert.deepEqual(may.period, { from: 1, to: 31 });
  const fomc12 = byKey(monthItems(db, 2026, 12, cal), 't:t-12-3-01');
  assert.equal(fomc12.date, '2026-12-16'); assert.equal(fomc12.dateKind, 'guess'); assert.equal(fomc12.week, 3);
});

test('記録の日付で位置が動く', () => {
  const db = sampleDb();
  db.years[2026].entries.find(e => e.id === 'e-t-03-3-01').date = '2026-04-01';
  const m4 = monthItems(db, 2026, 4, cal);
  const moved = byKey(m4, 't:t-03-3-01');
  assert.ok(moved); assert.equal(moved.month, 4); assert.equal(moved.week, 1);
  assert.equal(byKey(monthItems(db, 2026, 3, cal), 't:t-03-3-01'), undefined);
  // 日付のある臨時は日付から、日付の無い臨時は自身の month・week から位置を決める
  db.years[2026].entries.find(e => e.id === 'a-sample01-0001').week = 1;
  assert.equal(byKey(monthItems(db, 2026, 3, cal), 'a:a-sample01-0001').week, 4);
  db.years[2026].entries.find(e => e.id === 'a-sample02-0002').week = 2;
  assert.equal(byKey(monthItems(db, 2026, 3, cal), 'a:a-sample02-0002').week, 2);
});

test('翌年のファイルが無くても定例だけを返す', () => {
  const db = sampleDb();
  assert.equal(db.years[2027], undefined);
  const w = weekItems(db, { year: 2027, month: 1, week: 1 }, cal);
  assert.deepEqual(w.map(i => i.key), ['t:t-01-1-01']);
  assert.equal(w[0].date, '2027-01-04');
  assert.ok(placeYear(db, 2027, cal).every(i => i.key.startsWith('t:')));
});

test('去年の今ごろ・過去のメモ', () => {
  const db = sampleDb();
  assert.deepEqual(pastSameWeek(db, { year: 2026, month: 3, week: 2 }, cal).map(x => x.year), [2025, 2024]);
  assert.deepEqual(pastSameWeek(db, { year: 2026, month: 3, week: 2 }, cal, 1).map(x => x.year), [2025]);
  assert.ok(pastSameWeek(db, { year: 2026, month: 3, week: 2 }, cal).every(x => x.items.every(i => i.memo !== '')));
  assert.deepEqual(pastMemos(db, 't-03-2-01', 2026).map(x => [x.year, x.date, x.memo]),
    [[2025, '', '見本：2025年3月のSQ値は前日の終値より上'], [2024, '', '見本：2024年3月のSQは静か']]);
  assert.deepEqual(pastMemos(db, 't-03-2-01', 2025).map(x => x.year), [2024]);
});

test('定例への記録は1件にまとまる', () => {
  const db = sampleDb();
  const tSQ = db.master.templates.find(t => t.id === 't-03-2-01');
  const e1 = upsertTemplateEntry(db.years[2026], tSQ, { memo: 'a' });
  const e2 = upsertTemplateEntry(db.years[2026], tSQ, { memo: 'b' });
  assert.equal(e1.id, 'e-t-03-2-01'); assert.equal(e2.id, e1.id);
  assert.equal(db.years[2026].entries.filter(e => e.id === 'e-t-03-2-01').length, 1);
  assert.equal(e2.memo, 'b'); assert.equal(e2.title, SQ_TITLE); assert.equal(e2.templateId, 't-03-2-01');
  assert.equal('updatedAt' in e2, false);                                        // updatedAt は同期側が付ける
  // 削除印付きの記録が残っていたら作り直す（同じ id を2件にしない）
  const t5 = db.master.templates.find(t => t.id === 't-05-1-01');
  db.years[2026].entries.push({ id: 'e-t-05-1-01', templateId: 't-05-1-01', date: '2026-05-01', title: '旧名', memo: '古い', updatedAt: T_OLD, deleted: true });
  const e3 = upsertTemplateEntry(db.years[2026], t5, { memo: '新' });
  assert.equal(db.years[2026].entries.filter(e => e.id === 'e-t-05-1-01').length, 1);
  assert.deepEqual([e3.deleted, e3.memo, e3.date, e3.title], [false, '新', '', 'Sell in May']);
  // 作った後で定例名を変えても、記録の名前は変わらない
  tSQ.title = '改名した定例';
  assert.equal(byKey(monthItems(db, 2026, 3, cal), 't:t-03-2-01').title, SQ_TITLE);
  assert.equal(byKey(monthItems(db, 2027, 3, cal), 't:t-03-2-01').title, '改名した定例');
});

test('公表日程の未入力の数', () => {
  const db = sampleDb();
  assert.equal(unscheduledCount(db, 2026), 1);   // 12月の FOMC
  assert.equal(unscheduledCount(db, 2027), 2);   // 年のファイルが無い
});

test('空の形・削除印・見本の控え', () => {
  assert.deepEqual(emptyMaster(), { schema: 1, categories: [], templates: [], notes: [], holidayOverrides: [], stocks: [] });
  assert.deepEqual(emptyYear(2027), { schema: 1, year: 2027, entries: [], reviews: [], stockNotes: [] });
  assert.deepEqual(alive([{ id: 1, deleted: false }, { id: 2, deleted: true }, { id: 3 }]).map(x => x.id), [1, 3]);
  const st = memoryStorage();
  assert.equal(st.getItem('k'), null);
  st.setItem('k', 1); assert.equal(st.getItem('k'), '1');
  st.removeItem('k'); assert.equal(st.getItem('k'), null);
});
