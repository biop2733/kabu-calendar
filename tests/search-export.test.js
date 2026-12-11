import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCal } from '../src/core/market.js';
import { searchAll } from '../src/core/search.js';
import { exportJson, csvEvents, csvNotes, csvReviews, csvStocks, csvStockNotes } from '../src/core/export.js';
import { pickDaily } from '../src/core/daily.js';
import { sampleDb, TRICKY_MEMO, SQ_TITLE } from './fixtures.js';

const cal = makeCal([]);
const T0 = '2026-01-05T00:00:00.000Z';
const memoOf = (db, year, id) => db.years[year].entries.find(e => e.id === id);
const lines = csv => csv.slice(1).split('\r\n');   // 先頭の BOM を除いて行に分ける（セルの中の改行は \n）

test('検索：NFKC・小文字・全部の語を含む物', () => {
  const db = sampleDb();
  assert.ok(searchAll(db, 'ｓｑ', {}, cal).some(r => r.type === 'template' && r.itemKey === 't:t-03-2-01'));
  memoOf(db, 2025, 'e-t-03-2-01').memo = '見本：メモ。前場が荒れた';
  memoOf(db, 2025, 'e-t-12-2-01').memo = '見本：メモだけ';
  for (const q of ['メモ 荒れ', 'メモ　荒れ', '  荒れ   メモ ']) {
    const rs = searchAll(db, q, {}, cal);
    assert.deepEqual(rs.map(r => [r.type, r.year, r.month, r.itemKey]), [['entry', 2025, 3, 't:t-03-2-01']], q);
  }
  assert.ok(searchAll(db, 'メモだけ', {}, cal).every(r => r.itemKey === 't:t-12-2-01'));
  assert.deepEqual(searchAll(db, '', {}, cal), []);
  assert.deepEqual(searchAll(db, '   ', {}, cal), []);
});

test('検索：結果の形（臨時・振り返り・ルール）', () => {
  const db = sampleDb();
  const [a] = searchAll(db, '会見のあと', {}, cal);
  assert.equal(a.type, 'adhoc'); assert.equal(a.year, 2026); assert.equal(a.month, 3);
  assert.equal(a.itemKey, 'a:a-sample01-0001'); assert.equal(a.noteId, null);
  assert.equal(a.title, '見本：臨時の会見');
  assert.match(a.snippet, /会見のあと円高/);
  const [rv] = searchAll(db, '値動き', {}, cal);
  assert.deepEqual([rv.type, rv.year, rv.month, rv.itemKey, rv.noteId], ['review', 2026, 3, null, null]);
  const [n] = searchAll(db, '休むも相場', {}, cal);
  assert.deepEqual([n.type, n.year, n.month, n.itemKey, n.noteId], ['note', null, null, null, 'n-sample03-0003']);
  const t = searchAll(db, '大発会', {}, cal).find(r => r.type === 'template');
  assert.deepEqual([t.year, t.month, t.itemKey, t.noteId], [null, 1, 't:t-01-1-01', null]);
  // タグを含むメモも文字のまま（snippet は改行を空白にする）
  const [x] = searchAll(db, 'onerror', {}, cal);
  assert.equal(x.itemKey, 'a:a-sample02-0002');
  assert.ok(x.snippet.includes('<img src=x onerror=alert(1)>'));
  assert.ok(!x.snippet.includes('\n'));
});

test('検索：年を指定したら年を持たない結果は出さない／絞り込み／削除印', () => {
  const db = sampleDb();
  const y = searchAll(db, '見本', { year: 2025 }, cal);
  assert.ok(y.length > 0);
  assert.ok(y.every(r => r.year === 2025 && r.type !== 'template' && r.type !== 'note'));
  assert.ok(searchAll(db, '見本', {}, cal).some(r => r.type === 'note'));
  // 削除印付きは出ない（記録・ルール・定例・振り返り）
  memoOf(db, 2026, 'a-sample03-0003').memo = '見本：ここだけの語';
  assert.deepEqual(searchAll(db, 'ここだけの語', {}, cal), []);
  memoOf(db, 2026, 'a-sample03-0003').deleted = false;                    // 削除印を外せば出る（空振りしていない）
  assert.equal(searchAll(db, 'ここだけの語', {}, cal).length, 1);
  db.master.notes[2].deleted = true;
  assert.deepEqual(searchAll(db, '休むも相場', {}, cal), []);
  db.master.templates.find(t => t.id === 't-01-1-01').deleted = true;
  assert.deepEqual(searchAll(db, '大発会', {}, cal), []);
  db.years[2026].reviews[0].deleted = true;
  assert.deepEqual(searchAll(db, '値動き', {}, cal), []);
  // 重要度・カテゴリ・種類
  assert.ok(searchAll(db, 'sq', { minImportance: 3 }, cal).length > 0);
  assert.deepEqual(searchAll(db, 'sell', { minImportance: 3 }, cal), []);            // Sell in May は重要度 2
  assert.equal(searchAll(db, 'sell', { categoryId: 'c5' }, cal).length, 1);
  assert.deepEqual(searchAll(db, 'sell', { categoryId: 'c4' }, cal), []);
  assert.ok(searchAll(db, 'sq', { type: 'entry' }, cal).every(r => r.type === 'entry'));
  assert.equal(searchAll(db, 'sq', { type: 'entry', year: 2024 }, cal).length, 2);
});

test('CSV：予定と記録', () => {
  const db = sampleDb();
  memoOf(db, 2026, 'e-t-03-3-01').memo = 'a,"b"\nc';
  const ev = csvEvents(db, cal);
  assert.ok(ev.startsWith('﻿年,月,週,実日付,目安日,種別,カテゴリ,内容,影響,重要度,メモ\r\n'));
  assert.ok(ev.endsWith('\r\n'));
  const ls = lines(ev);
  assert.equal(ls.pop(), '');
  assert.equal(ls.length, 1 + 12);   // 見出し＋記録 8件（2024:2・2025:3・2026:3）＋記録の無い定例 4件
  // メモは1セル（引用符で包み、" は "" にする）
  assert.ok(ls.includes('2026,3,3,2026-03-18,,定例,金融政策,FOMC,見本：結果は日本時間の翌朝,★★★,"a,""b""\nc"'));
  assert.ok(ls.includes(`2026,3,3,,,臨時,その他,見本：日付未定の催し,,★,"${TRICKY_MEMO.replaceAll('"', '""')}"`));
  // 日付を入れていない定例は目安日、臨時は実日付
  assert.equal(ls[1], `2024,3,2,,2024-03-08,定例,需給,${SQ_TITLE},見本：清算の売買で値が飛びやすい,★★★,見本：2024年3月のSQは静か`);
  assert.ok(ls.includes('2026,3,4,2026-03-24,,臨時,その他,見本：臨時の会見,見本：前日に予定が出た,★★,見本：会見のあと円高'));
  // 記録の無い定例は年が空欄（月・週の順）
  assert.deepEqual(ls.filter(l => l.startsWith(',')), [
    ',1,1,,,定例,季節性・アノマリー,大発会,見本：年初の売買が集まる,★★,',
    ',3,4,,,定例,配当・優待,権利付最終日,見本：配当取りの買いが入りやすい,★★★,',
    ',5,1,,,定例,季節性・アノマリー,Sell in May,見本：夏に向けて手じまいの話が増える,★★,',
    ',12,3,,,定例,金融政策,FOMC,見本：年内最後の会合,★★★,']);
  // 削除印付きは除く（記録・定例）
  assert.ok(!ev.includes('取り消した記録'));
  db.master.templates.find(t => t.id === 't-05-1-01').deleted = true;
  assert.ok(!csvEvents(db, cal).includes('Sell in May'));
  // 年の順
  assert.deepEqual([...new Set(ls.slice(1).map(l => l.split(',')[0]))], ['2024', '2025', '2026', '']);
});

test('CSV：ルール・格言、振り返り、JSON', () => {
  const db = sampleDb();
  db.master.notes.push({ id: 'n-sample04-0004', kind: 'rule', text: '見本：二つのきっかけ', reason: '',
    links: [{ year: 2025, entryId: 'e-t-03-2-01' }, { year: 2026, entryId: 'a-sample01-0001' }, { year: 2030, entryId: 'e-x' }],
    createdAt: '2026-02-01T00:00:00.000Z', updatedAt: T0, deleted: false });
  db.master.notes.push({ id: 'n-sample05-0005', kind: 'rule', text: '見本：消したルール', reason: '', links: [],
    createdAt: T0, updatedAt: T0, deleted: true });
  const ns = csvNotes(db);
  assert.ok(ns.startsWith('﻿種別,本文,理由／出典,きっかけ\r\n'));
  assert.deepEqual(lines(ns), [
    '種別,本文,理由／出典,きっかけ',
    `ルール,見本：SQ週は新規の買いを急がない,見本：清算の売買で値が飛ぶため,2025年3月 ${SQ_TITLE}`,
    'ルール,見本：臨時の会見の前は持ち高を減らす,見本：取り消した記録がきっかけ,',   // 削除印付きの記録へのきっかけは出さない
    '格言,見本：休むも相場,見本：相場の言い伝え,',
    `ルール,見本：二つのきっかけ,,2025年3月 ${SQ_TITLE} / 2026年3月 見本：臨時の会見`,
    '']);

  db.years[2025].reviews.push({ id: 'rv-00', month: 0, text: '見本：年の総括', updatedAt: T0, deleted: false });
  db.years[2025].reviews.push({ id: 'rv-12', month: 12, text: '見本：消した振り返り', updatedAt: T0, deleted: true });
  db.years[2024].reviews.push({ id: 'rv-05', month: 5, text: '見本：5月, "静か"', updatedAt: T0, deleted: false });
  db.years[2024].reviews.push({ id: 'rv-06', month: 6, text: '見本：改行だけ\n2行目', updatedAt: T0, deleted: false });
  const rv = csvReviews(db);
  assert.ok(rv.startsWith('﻿年,月,本文\r\n'));
  assert.deepEqual(lines(rv), ['年,月,本文', '2024,5,"見本：5月, ""静か"""', '2024,6,"見本：改行だけ\n2行目"', '2025,0,見本：年の総括', '2026,3,見本：3月はSQ週に値動きが荒かった', '']);

  const j = JSON.parse(exportJson(db));
  assert.ok(j.master.templates.length > 0);
  assert.deepEqual(j, JSON.parse(JSON.stringify({ master: db.master, years: db.years })));   // 削除印付きも含む
  assert.ok(j.years['2026'].entries.some(e => e.id === 'a-sample03-0003' && e.deleted));
});

test('今日の1件', () => {
  const db = sampleDb();
  const notes = db.master.notes;
  assert.equal(pickDaily(notes, '2026-12-10').id, pickDaily(notes, '2026-12-10').id);
  assert.notEqual(pickDaily(notes, '2026-12-10', 1).id, pickDaily(notes, '2026-12-10').id);
  assert.equal(pickDaily([], '2026-12-10'), null);
  assert.equal(pickDaily([{ ...notes[0], deleted: true }], '2026-12-10'), null);
  // createdAt 順に並べ、(1970-01-01 からの日数 + offset) % 件数 番目。削除印付きは数えない
  const mk = (id, createdAt, deleted = false) => ({ id, kind: 'rule', text: id, reason: '', links: [], createdAt, updatedAt: T0, deleted });
  const list = [mk('n-c', '2026-03-01T00:00:00.000Z'), mk('n-x', '2026-01-15T00:00:00.000Z', true), mk('n-a', '2026-01-01T00:00:00.000Z'),
    mk('n-b', '2026-02-01T00:00:00.000Z')];
  const days = Date.UTC(2026, 11, 10) / 86400000;
  const sorted = ['n-a', 'n-b', 'n-c'];
  assert.equal(pickDaily(list, '2026-12-10').id, sorted[days % 3]);
  assert.equal(pickDaily(list, '2026-12-11').id, sorted[(days + 1) % 3]);
  assert.equal(pickDaily(list, '2026-12-10', 2).id, sorted[(days + 2) % 3]);
  assert.equal(pickDaily(list, '2026-12-10', -1).id, sorted[(days - 1) % 3]);
});

// ---- 銘柄（名前は「見本：」、コードは実在しない 9999・999A など） ----
const stk = (id, code, name, p = {}) => ({ id, code, name, status: 'watch', priority: 2, rangeLow: null, rangeHigh: null, stopLoss: null, takeProfit: null,
  costPrice: null, price: null, priceDate: '', reason: '', tags: [], earningsDate: '', rightsMonths: [], createdAt: T0, updatedAt: T0, deleted: false, ...p });
const snote = (id, stockId, date, text, price = null, deleted = false) => ({ id, stockId, date, text, price, createdAt: `${date}T01:00:00.000Z`, updatedAt: T0, deleted });
function withStocks(db) {
  db.master.stocks = [
    stk('s-ex01-0001', '9999', '見本：架空工業', { reason: '見本：受注が戻る見込み', tags: ['見本テーマ', '半導体'], priority: 3, rangeLow: 2400, rangeHigh: 2600,
      price: 2710, priceDate: '2026-12-09', earningsDate: '2027-02-10', rightsMonths: [3, 9] }),
    stk('s-ex02-0002', '999A', '見本：架空商事', { status: 'pass' }),
    stk('s-ex03-0003', '9998', '見本：消した銘柄', { reason: '見本：消した銘柄だけの語', deleted: true }),
  ];
  db.years[2026].stockNotes = [
    snote('sn-ex01-0001', 's-ex01-0001', '2026-12-09', '見本：決算前に様子見, "様子"', 2710),
    snote('sn-ex02-0002', 's-ex03-0003', '2026-12-08', '見本：消した銘柄のメモ'),
    snote('sn-ex03-0003', 's-ex01-0001', '2026-12-01', '見本：消したメモ', null, true),
  ];
  db.years[2025].stockNotes = [snote('sn-ex04-0004', 's-ex01-0001', '2025-06-02', '見本：去年のメモ\n2行目', 1980.5)];
  return db;
}

test('検索：銘柄のコード・名前・狙う理由・タグ、銘柄のメモの本文で見つける', () => {
  const db = withStocks(sampleDb());
  for (const q of ['9999', '架空工業', '受注', '半導体', '見本テーマ']) {
    const rs = searchAll(db, q, {}, cal).filter(r => r.type === 'stock');
    assert.deepEqual(rs.map(r => [r.stockId, r.title]), [['s-ex01-0001', '見本：架空工業（9999）']], q);
  }
  assert.equal(searchAll(db, '999a', {}, cal)[0].stockId, 's-ex02-0002');   // 見送りも探せる。英字は大小を問わない
  const [n] = searchAll(db, '様子見', {}, cal);
  assert.deepEqual([n.type, n.year, n.month, n.stockId, n.stockNoteId], ['stockNote', 2026, 12, 's-ex01-0001', 'sn-ex01-0001']);
  assert.match(n.title, /見本：架空工業（9999）のメモ/);
  assert.match(n.snippet, /決算前に様子見/);
  // 種類「銘柄」は銘柄とメモの両方。年を指定したらメモだけ（銘柄は年を持たない）
  assert.deepEqual(searchAll(db, '見本', { type: 'stock' }, cal).map(r => r.type).sort(), ['stock', 'stock', 'stockNote', 'stockNote']);
  assert.deepEqual(searchAll(db, '見本', { type: 'stock', year: 2025 }, cal).map(r => r.stockNoteId), ['sn-ex04-0004']);
  assert.ok(searchAll(db, '架空', { type: 'note' }, cal).every(r => r.type === 'note'));
  // 重要度の絞り込みは銘柄の優先度で見る（メモはその銘柄の優先度）
  assert.deepEqual(searchAll(db, '見本', { type: 'stock', minImportance: 3 }, cal).map(r => r.stockNoteId || r.stockId), ['s-ex01-0001', 'sn-ex01-0001', 'sn-ex04-0004']);
});

test('検索：削除した銘柄・メモ、削除した銘柄のメモは出さない', () => {
  const db = withStocks(sampleDb());
  assert.deepEqual(searchAll(db, '消した銘柄だけの語', {}, cal), []);
  assert.deepEqual(searchAll(db, '消した銘柄のメモ', {}, cal), []);
  assert.deepEqual(searchAll(db, '消したメモ', {}, cal), []);
  db.master.stocks[2].deleted = false;                                   // 削除を外せば出る（空振りしていない）
  assert.equal(searchAll(db, '消した銘柄だけの語', {}, cal).length, 1);
  assert.equal(searchAll(db, '消した銘柄のメモ', {}, cal).length, 1);
  db.years[2026].stockNotes[2].deleted = false;
  assert.equal(searchAll(db, '消したメモ', {}, cal).length, 1);
});

test('CSV：銘柄・銘柄のメモ（削除した物は除く）。ルールのきっかけに銘柄のメモ', () => {
  const db = withStocks(sampleDb());
  const s = csvStocks(db);
  assert.ok(s.startsWith('﻿コード,銘柄名,状態,優先度,狙う価格帯の下限,狙う価格帯の上限,損切りの目安,利確の目安,取得単価,株価,株価を書いた日,狙う理由,タグ,次の決算発表日,権利確定月\r\n'));
  assert.deepEqual(lines(s), [
    'コード,銘柄名,状態,優先度,狙う価格帯の下限,狙う価格帯の上限,損切りの目安,利確の目安,取得単価,株価,株価を書いた日,狙う理由,タグ,次の決算発表日,権利確定月',
    '9999,見本：架空工業,監視中,★★★,2400,2600,,,,2710,2026-12-09,見本：受注が戻る見込み,見本テーマ 半導体,2027-02-10,3月・9月',
    '999A,見本：架空商事,見送り,★★,,,,,,,,,,,',
    '']);
  const sn = csvStockNotes(db);
  assert.ok(sn.startsWith('﻿コード,銘柄名,日付,株価,本文\r\n'));
  assert.deepEqual(lines(sn), [
    'コード,銘柄名,日付,株価,本文',
    '9999,見本：架空工業,2025-06-02,1980.5,"見本：去年のメモ\n2行目"',
    '9999,見本：架空工業,2026-12-09,2710,"見本：決算前に様子見, ""様子"""',
    '']);
  db.master.notes.push({ id: 'n-ex01-0001', kind: 'rule', text: '見本：銘柄のメモから', reason: '',
    links: [{ year: 2026, stockNoteId: 'sn-ex01-0001' }, { year: 2026, stockNoteId: 'sn-ex02-0002' }],
    createdAt: '2026-12-10T00:00:00.000Z', updatedAt: T0, deleted: false });
  assert.equal(lines(csvNotes(db)).at(-2), 'ルール,見本：銘柄のメモから,,見本：架空工業（9999）のメモ 2026/12/9');   // 削除した銘柄のメモは出さない
  // 古いデータ（stocks・stockNotes が無い）は見出しだけ
  assert.deepEqual(lines(csvStocks(sampleDb())).slice(1), ['']);
  assert.deepEqual(lines(csvStockNotes(sampleDb())).slice(1), ['']);
});
