import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCal } from '../src/core/market.js';
import { evalDateRule } from '../src/core/daterule.js';
import { emptyMaster, emptyYear } from '../src/core/model.js';
import { mergeDocs } from '../src/core/merge.js';
import {
  normCode, parsePrice, stockZone, stockRangeBad, holdState, priceAge, sortStocks, stockEvents, stockNotesOf, fmtYen, fmtPct,
} from '../src/core/stocks.js';
import { sampleDb } from './fixtures.js';

// 銘柄はすべて架空（名前は「見本：」、コードは実在しない 9999・999A など）
const cal = makeCal([]);
const T0 = '2026-01-05T00:00:00.000Z';
const stock = (id, code, patch = {}) => ({
  id, code, name: `見本：架空${code}`, status: 'watch', priority: 2, rangeLow: null, rangeHigh: null, stopLoss: null, takeProfit: null,
  costPrice: null, price: null, priceDate: '', reason: '', tags: [], earningsDate: '', rightsMonths: [],
  createdAt: T0, updatedAt: T0, deleted: false, ...patch,
});
const snote = (id, stockId, date, text, patch = {}) => ({ id, stockId, date, text, price: null, createdAt: `${date}T01:00:00.000Z`, updatedAt: T0, deleted: false, ...patch });

test('normCode：全角は半角、英字は大文字。4文字の英数字だけ', () => {
  assert.equal(normCode('７２０３'), '7203');
  assert.equal(normCode('130a'), '130A');
  assert.equal(normCode(' 999a '), '999A');
  assert.equal(normCode('72031'), null);
  assert.equal(normCode('720'), null);
  assert.equal(normCode('72-3'), null);
  assert.equal(normCode(''), null);
  assert.equal(normCode(null), null);
});

test('parsePrice：全角・カンマ・円を取り除いて読む。小数は1桁まで。読めなければ NaN、空は null', () => {
  assert.equal(parsePrice('２，５００'), 2500);
  assert.equal(parsePrice('2,500円'), 2500);
  assert.equal(parsePrice('2500.5'), 2500.5);
  assert.equal(parsePrice('2500.'), 2500);   // 小数を打っている途中
  assert.equal(parsePrice('２５００．５'), 2500.5);
  assert.ok(Number.isNaN(parsePrice('2500.55')));
  assert.ok(Number.isNaN(parsePrice('abc')));
  assert.ok(Number.isNaN(parsePrice('-100')));
  assert.ok(Number.isNaN(parsePrice('0')));
  assert.ok(Number.isNaN(parsePrice('1e5')));
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice('   '), null);
  assert.equal(parsePrice(null), null);
});

test('stockZone：帯の中・上・下・無し、片方だけの帯', () => {
  const band = p => stock('s1', '9999', { rangeLow: 2400, rangeHigh: 2600, price: p });
  assert.deepEqual(stockZone(band(2500)), { kind: 'in', pct: null });
  assert.deepEqual(stockZone(band(2400)), { kind: 'in', pct: null });
  assert.deepEqual(stockZone(band(2600)), { kind: 'in', pct: null });
  const up = stockZone(band(2710));
  assert.equal(up.kind, 'above');
  assert.ok(Math.abs(up.pct - 4.06) < 0.01, `pct ${up.pct}`);
  assert.deepEqual(stockZone(band(2352)), { kind: 'below', pct: 2 });
  assert.deepEqual(stockZone(band(null)), { kind: 'none', pct: null });
  assert.deepEqual(stockZone(stock('s1', '9999', { price: 2500 })), { kind: 'none', pct: null });
  assert.equal(stockZone(stock('s1', '9999', { rangeHigh: 2600, price: 2500 })).kind, 'in');
  assert.equal(stockZone(stock('s1', '9999', { rangeHigh: 2600, price: 2700 })).kind, 'above');
  assert.equal(stockZone(stock('s1', '9999', { rangeLow: 2400, price: 2300 })).kind, 'below');
  assert.equal(stockZone(stock('s1', '9999', { rangeLow: 2400, price: 2450 })).kind, 'in');
});

test('stockZone：下限＞上限は none（帯の中に数えない）。stockRangeBad はその誤りを見る', () => {
  const bad = p => stock('s1', '9999', { rangeLow: 2600, rangeHigh: 2400, price: p });
  assert.deepEqual(stockZone(bad(2500)), { kind: 'none', pct: null });
  assert.deepEqual(stockZone(bad(2700)), { kind: 'none', pct: null });
  assert.deepEqual(stockZone(bad(2300)), { kind: 'none', pct: null });
  assert.equal(stockRangeBad(bad(2500)), true);
  assert.equal(stockRangeBad(stock('s1', '9999', { rangeLow: 2500, rangeHigh: 2500 })), false);   // 同じ値は誤りでない
  assert.equal(stockZone(stock('s1', '9999', { rangeLow: 2500, rangeHigh: 2500, price: 2500 })).kind, 'in');
  assert.equal(stockRangeBad(stock('s1', '9999', { rangeLow: 2600 })), false);
  assert.equal(stockRangeBad(stock('s1', '9999', { rangeHigh: 2400 })), false);
});

test('holdState：損益と、損切り・利確に達したか', () => {
  assert.deepEqual(holdState(stock('s1', '9999', { costPrice: 2000, price: 2100 })), { pnlPct: 5, hit: null });
  assert.equal(holdState(stock('s1', '9999', { costPrice: 2000, price: 1850, stopLoss: 1900 })).hit, 'stop');
  assert.equal(holdState(stock('s1', '9999', { costPrice: 2000, price: 1900, stopLoss: 1900 })).hit, 'stop');
  assert.equal(holdState(stock('s1', '9999', { costPrice: 2000, price: 2450, takeProfit: 2400 })).hit, 'take');
  assert.equal(holdState(stock('s1', '9999', { costPrice: 2000, price: 2400, takeProfit: 2400 })).hit, 'take');   // 株価＝利確
  assert.equal(holdState(stock('s1', '9999', { costPrice: 2000, price: 2350, takeProfit: 2400 })).hit, null);
  assert.deepEqual(holdState(stock('s1', '9999', { price: 2100 })), { pnlPct: null, hit: null });
  assert.deepEqual(holdState(stock('s1', '9999', { costPrice: 2000 })), { pnlPct: null, hit: null });
});

test('priceAge：株価を書いてからの日数', () => {
  assert.equal(priceAge(stock('s1', '9999', { priceDate: '2026-12-10' }), '2026-12-10'), 0);
  assert.equal(priceAge(stock('s1', '9999', { priceDate: '2026-12-02' }), '2026-12-10'), 8);
  assert.equal(priceAge(stock('s1', '9999', { priceDate: '2025-12-31' }), '2026-01-02'), 2);
  assert.equal(priceAge(stock('s1', '9999', { priceDate: '' }), '2026-12-10'), null);
});

test('sortStocks：帯の中 → 上の距離の近い順 → 優先度の高い順 → コード順。見送りは最後', () => {
  const list = [
    stock('pass', '9990', { status: 'pass', rangeLow: 100, rangeHigh: 200, price: 150, priority: 3 }),
    stock('far', '9991', { rangeHigh: 1000, price: 1200 }),                  // 上に 16.7%
    stock('near', '9992', { rangeHigh: 1000, price: 1050 }),                 // 上に 4.8%
    stock('none', '9993', { priority: 3 }),
    stock('in2', '9995', { rangeLow: 100, rangeHigh: 200, price: 150, priority: 2 }),
    stock('in3', '9996', { rangeLow: 100, rangeHigh: 200, price: 150, priority: 3, status: 'hold' }),
    stock('nearB', '999A', { rangeHigh: 1000, price: 1050, priority: 3 }),   // near と同じ距離で優先度が高い
    stock('below', '9994', { rangeLow: 1000, price: 900 }),
  ];
  const ids = sortStocks(list, '2026-12-10').map(s => s.id);
  assert.deepEqual(ids, ['in3', 'in2', 'nearB', 'near', 'far', 'below', 'none', 'pass']);
  assert.equal(list[0].id, 'pass', '元の配列を並べ替えた');
});

test('stockEvents：3月・9月の権利付最終日は既存の定例（月末の2営業日前）と同じ日。決算は期間内だけ', () => {
  const db = sampleDb();
  const tpl = db.master.templates.find(t => t.id === 't-03-4-01');
  const rightsOf = m => evalDateRule(tpl.dateRule, 2026, m, cal).dates[0];
  assert.equal(rightsOf(3), '2026-03-27');
  assert.equal(rightsOf(9), '2026-09-28');
  db.master.stocks = [stock('s1', '9999', { rightsMonths: [3, 9], earningsDate: '2026-05-12' })];
  const year = stockEvents(db, '2026-01-01', '2026-12-31', cal);
  assert.deepEqual(year.map(e => [e.date, e.kind, e.stock.id]),
    [[rightsOf(3), 'rights', 's1'], ['2026-05-12', 'earnings', 's1'], [rightsOf(9), 'rights', 's1']]);
  assert.deepEqual(stockEvents(db, '2026-05-01', '2026-05-11', cal), []);
  assert.deepEqual(stockEvents(db, '2026-05-12', '2026-05-12', cal).map(e => e.kind), ['earnings']);
});

test('stockEvents：見送り・削除は出さない。保有中は出す。年をまたぐ期間', () => {
  const db = sampleDb();
  db.master.stocks = [
    stock('s1', '9999', { rightsMonths: [12, 3], earningsDate: '2027-01-08' }),
    stock('s2', '999A', { status: 'hold', earningsDate: '2026-12-25' }),
    stock('s3', '9998', { status: 'pass', earningsDate: '2026-12-24', rightsMonths: [12] }),
    stock('s4', '9997', { deleted: true, earningsDate: '2026-12-24', rightsMonths: [12] }),
  ];
  const evs = stockEvents(db, '2026-12-20', '2027-01-10', cal);
  assert.deepEqual(evs.map(e => [e.date, e.kind, e.stock.id]),
    [['2026-12-25', 'earnings', 's2'], ['2026-12-28', 'rights', 's1'], ['2027-01-08', 'earnings', 's1']]);
  // 翌年の権利付最終日も拾う（2027年3月）
  const mar = evalDateRule(db.master.templates.find(t => t.id === 't-03-4-01').dateRule, 2027, 3, cal).dates[0];
  assert.deepEqual(stockEvents(db, '2027-01-11', '2027-03-31', cal).map(e => [e.date, e.kind]), [[mar, 'rights']]);
  assert.equal(stockEvents(db, '2026-12-20', '2027-03-31', cal).filter(e => e.kind === 'rights').map(e => e.date).join(), `2026-12-28,${mar}`);
});

test('stockNotesOf：2年にまたがるメモを新しい順に。削除済みと他の銘柄は除く', () => {
  const db = sampleDb();
  db.master.stocks = [stock('s1', '9999'), stock('s2', '999A')];
  db.years[2026].stockNotes = [
    snote('sn-a', 's1', '2026-11-02', '見本：11月のメモ'),
    snote('sn-b', 's1', '2026-12-10', '見本：12月のメモ（先に書いた）', { createdAt: '2026-12-10T01:00:00.000Z' }),
    snote('sn-c', 's1', '2026-12-10', '見本：12月のメモ（後で書いた）', { createdAt: '2026-12-10T05:00:00.000Z' }),
    snote('sn-d', 's2', '2026-12-09', '見本：別の銘柄'),
    snote('sn-e', 's1', '2026-12-08', '見本：消したメモ', { deleted: true }),
  ];
  db.years[2027] = { ...emptyYear(2027), stockNotes: [snote('sn-f', 's1', '2027-01-05', '見本：2027年のメモ')] };
  const got = stockNotesOf(db, 's1');
  assert.deepEqual(got.map(x => [x.year, x.note.id]), [[2027, 'sn-f'], [2026, 'sn-c'], [2026, 'sn-b'], [2026, 'sn-a']]);
  assert.deepEqual(stockNotesOf(db, 's9').map(x => x.note.id), []);
});

test('fmtYen・fmtPct', () => {
  assert.equal(fmtYen(2500), '2,500円');
  assert.equal(fmtYen(1234567.5), '1,234,567.5円');
  assert.equal(fmtYen(980), '980円');
  assert.equal(fmtYen(null), '');
  assert.equal(fmtPct(4.0590), '4.1%');
  assert.equal(fmtPct(2), '2.0%');
  assert.equal(fmtPct(-3.24), '-3.2%');
  assert.equal(fmtPct(-0.01), '0.0%');
});

test('空の形に stocks・stockNotes。古いデータ（配列が無い）でも計算が落ちない', () => {
  assert.deepEqual(emptyMaster().stocks, []);
  assert.deepEqual(emptyYear(2026).stockNotes, []);
  const old = sampleDb();   // stocks・stockNotes を持たない
  assert.equal('stocks' in old.master, false);
  assert.deepEqual(stockEvents(old, '2026-01-01', '2026-12-31', cal), []);
  assert.deepEqual(stockNotesOf(old, 's1'), []);
  // 古い版（配列が無い）と新しい版の統合：手元で足した銘柄が残る
  const local = { ...old.master, stocks: [stock('s1', '9999')] };
  const out = mergeDocs(old.master, local, old.master, '2026-12-10T00:00:00.000Z');
  assert.deepEqual(out.doc.stocks.map(s => s.id), ['s1']);
});
