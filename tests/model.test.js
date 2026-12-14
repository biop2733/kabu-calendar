import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCal } from '../src/core/market.js';
import {
  emptyMaster, emptyYear, alive, currentWeek, nextWeek, placeYear, monthItems, weekItems,
  pastSameWeek, pastMemos, upsertTemplateEntry, unscheduledCount, calWeek, nextCalWeek, rangeItems,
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

// ホームの今週・来週（今日を含む日曜〜土曜。2026-12-14 から）
const adhocRec = (id, date, title, month, week, importance = 2) =>
  ({ id, templateId: null, date, title, month, week, dateText: '', categoryId: 'c7', impact: '', importance, memo: '', updatedAt: T_OLD, deleted: false });
const rangeKeys = (db, wk) => rangeItems(db, wk.from, wk.to, cal).map(i => `${i.year}:${i.key}`);

test('ホームの今週：今日を含む日曜〜土曜、来週はその次の7日', () => {
  const w = { from: '2026-12-13', to: '2026-12-19' };
  assert.deepEqual(calWeek('2026-12-14'), w);   // 月曜
  assert.deepEqual(calWeek('2026-12-13'), w);   // 日曜
  assert.deepEqual(calWeek('2026-12-19'), w);   // 土曜
  assert.deepEqual(nextCalWeek(w), { from: '2026-12-20', to: '2026-12-26' });
  assert.deepEqual(calWeek('2026-12-01'), { from: '2026-11-29', to: '2026-12-05' });   // 月をまたぐ
  assert.deepEqual(calWeek('2026-12-28'), { from: '2026-12-27', to: '2027-01-02' });   // 年をまたぐ
  assert.deepEqual(nextCalWeek(calWeek('2026-12-28')), { from: '2027-01-03', to: '2027-01-09' });
});

test('範囲の項目：日付で拾う。年をまたぐと両方の年の項目が同じ配列に出る（古い年が先）', () => {
  const db = sampleDb();
  assert.deepEqual(rangeKeys(db, calWeek('2026-12-14')), ['2026:t:t-12-3-01']);   // FOMC の目安 12/16（SQ 12/11 は前の週）
  assert.deepEqual(rangeKeys(db, calWeek('2026-12-10')), ['2026:t:t-12-2-01']);   // SQ 12/11
  assert.deepEqual(rangeKeys(db, calWeek('2026-03-10')), ['2026:t:t-03-2-01']);   // SQ 3/13。削除印付きの 3/10 は出ない
  db.years[2026].entries.push(adhocRec('a-range01-0001', '2026-12-28', '見本：年末の催し', 12, 4));
  db.years[2027] = emptyYear(2027);
  db.years[2027].entries.push(
    adhocRec('a-range02-0002', '2027-01-03', '見本：範囲の外の催し', 1, 1),
    adhocRec('a-range03-0003', '2027-01-02', '見本：年明けの催し', 1, 1),
    adhocRec('a-range04-0004', '2027-01-01', '見本：元日の催し', 1, 1, 3));
  const wk = calWeek('2026-12-28');
  const items = rangeItems(db, wk.from, wk.to, cal);
  assert.deepEqual(items.map(i => `${i.year}:${i.key}`), ['2026:a:a-range01-0001', '2027:a:a-range04-0004', '2027:a:a-range03-0003']);
  assert.deepEqual(items.map(i => i.date), ['2026-12-28', '2027-01-01', '2027-01-02']);
  // 来週（1/3〜1/9）は 2027年だけ：1/3 の催しと定例の大発会 1/4
  assert.deepEqual(rangeKeys(db, nextCalWeek(wk)), ['2027:a:a-range02-0002', '2027:t:t-01-1-01']);
});

test('範囲の項目：時期（period）は範囲にかかれば入り、かからなければ入らない', () => {
  const db = sampleDb();
  db.master.templates.push({ id: 't-12-1-09', month: 12, week: 1, order: 9, dateText: '上旬', dateRule: { kind: 'period', from: 1, to: 10 },
    categoryId: 'c5', title: '見本：12月上旬の時期', impact: '', importance: 2, active: true, updatedAt: T_OLD, deleted: false });
  const has = (today, key) => rangeKeys(db, calWeek(today)).includes(key);
  assert.equal(has('2026-12-01', '2026:t:t-12-1-09'), true);    // 11/29〜12/5：月をまたいでかかる
  assert.equal(has('2026-12-10', '2026:t:t-12-1-09'), true);    // 12/6〜12/12：10日までにかかる
  assert.equal(has('2026-12-14', '2026:t:t-12-1-09'), false);   // 12/13〜12/19
  assert.equal(has('2026-11-25', '2026:t:t-12-1-09'), false);   // 11/22〜11/28
  assert.equal(has('2026-04-28', '2026:t:t-05-1-01'), true);    // 5月中：4/26〜5/2
  assert.equal(has('2026-05-20', '2026:t:t-05-1-01'), true);    // 5/17〜5/23（置いた週＝第1週ではなく時期で見る）
  assert.equal(has('2026-04-20', '2026:t:t-05-1-01'), false);   // 4/19〜4/25
});

test('範囲の項目：日付の無い記録・定例は、置いた週の区切り（1〜7／8〜14／15〜21／22〜月末）が重なれば入る', () => {
  const db = sampleDb();
  db.years[2026].entries.push(adhocRec('a-range05-0005', '', '見本：年末の日付未定', 12, 4));
  const has = (today, key) => rangeKeys(db, calWeek(today)).includes(key);
  // 3月第3週（15〜21日）の日付未定の臨時
  assert.equal(has('2026-03-21', '2026:a:a-sample02-0002'), true);    // 3/15〜3/21
  assert.equal(has('2026-03-14', '2026:a:a-sample02-0002'), false);   // 3/8〜3/14
  assert.equal(has('2026-03-22', '2026:a:a-sample02-0002'), false);   // 3/22〜3/28
  // 12月第4週（22〜31日）：12/20〜12/26 と 12/27〜1/2 の両方に出る
  assert.equal(has('2026-12-14', '2026:a:a-range05-0005'), false);
  assert.equal(has('2026-12-20', '2026:a:a-range05-0005'), true);
  assert.equal(has('2026-12-28', '2026:a:a-range05-0005'), true);
  // 第4週は月末まで：11月第4週（22〜30日）は 11/29〜12/5 にもかかる
  db.years[2026].entries.push(adhocRec('a-range06-0006', '', '見本：11月末の日付未定', 11, 4));
  assert.equal(has('2026-11-30', '2026:a:a-range06-0006'), true);
  // 目安の無い公表日程（2027年は記録が無く日付が出ない）は定例の month・week
  assert.equal(has('2027-03-17', '2027:t:t-03-3-01'), true);    // 3/14〜3/20
  assert.equal(has('2027-03-10', '2027:t:t-03-3-01'), false);   // 3/7〜3/13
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
