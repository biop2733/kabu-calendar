import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeDocs } from '../src/core/merge.js';

// 設計書 7 章「統合の決まり」の表をそのまま試す
const T0 = '2026-12-01T00:00:00.000Z';   // 前回読んだ時点（base）
const TL = '2026-12-10T12:00:00.000Z';   // 手元（local）の更新
const TR = '2026-12-10T13:00:00.000Z';   // 取り直した物（remote）の更新
const NOW = '2026-12-10T14:00:00.000Z';
const ID = 'e-t-03-2-01';

const rec = (patch = {}) => ({ id: ID, templateId: 't-03-2-01', date: '', title: 'メジャーSQ', memo: '元の文', updatedAt: T0, deleted: false, ...patch });
const adhoc = (id, patch = {}) => ({ id, templateId: null, date: '', title: '臨時', month: 3, week: 1, dateText: '', categoryId: 'c7',
  impact: '', importance: 1, memo: '', updatedAt: T0, deleted: false, ...patch });
const yearDoc = (entries, extra = {}) => ({ schema: 1, year: 2026, entries, reviews: [], ...extra });
const pick = (out, id = ID, coll = 'entries') => out.doc[coll].find(x => x.id === id);
const merge3 = (b, l, r) => mergeDocs(yearDoc([b]), yearDoc([l]), yearDoc([r]), NOW);

test('片方だけが変えた → 変えた側／どちらも変えていない → remote', () => {
  let out = merge3(rec(), rec({ memo: 'localの文', updatedAt: TL }), rec());
  assert.deepEqual(pick(out), rec({ memo: 'localの文', updatedAt: TL }));
  assert.equal(out.textMerged, false);
  out = merge3(rec(), rec(), rec({ memo: 'remoteの文', importance: 3, updatedAt: TR }));
  assert.deepEqual(pick(out), rec({ memo: 'remoteの文', importance: 3, updatedAt: TR }));
  // どちらの updatedAt も base と同じ → remote（中身が違っても）
  out = merge3(rec(), rec({ title: '手元の名前' }), rec({ title: '取り直した名前' }));
  assert.equal(pick(out).title, '取り直した名前');
  assert.equal(out.textMerged, false);
});

test('両方が memo を変えた → 新しい方を本文に、古い方を末尾に付ける', () => {
  let out = merge3(rec(), rec({ memo: 'localの文', updatedAt: TL }), rec({ memo: 'remoteの文', updatedAt: TR }));
  let r = pick(out);
  assert.equal(r.memo, 'remoteの文\n\n【別の端末の内容 2026-12-10 21:00】\nlocalの文');
  assert.equal(r.updatedAt, NOW);
  assert.equal(out.textMerged, true);
  // 手元の方が新しいとき
  out = merge3(rec(), rec({ memo: 'localの文', updatedAt: TR }), rec({ memo: 'remoteの文', updatedAt: TL }));
  r = pick(out);
  assert.equal(r.memo, 'localの文\n\n【別の端末の内容 2026-12-10 21:00】\nremoteの文');
  assert.equal(r.updatedAt, NOW);
  assert.equal(out.textMerged, true);
});

test('両方が同じ文に変えた → 付け足さない', () => {
  const out = merge3(rec(), rec({ memo: '同じ文', updatedAt: TL }), rec({ memo: '同じ文', updatedAt: TR }));
  assert.equal(pick(out).memo, '同じ文');
  assert.equal(out.textMerged, false);
});

test('片方の文が空なら付け足さない', () => {
  let out = merge3(rec(), rec({ memo: '', updatedAt: TL }), rec({ memo: 'remoteの文', updatedAt: TR }));
  assert.equal(pick(out).memo, 'remoteの文');
  assert.equal(out.textMerged, false);
  out = merge3(rec(), rec({ memo: 'localの文', updatedAt: TL }), rec({ memo: '', updatedAt: TR }));
  assert.equal(pick(out).memo, 'localの文');
  assert.equal(out.textMerged, false);
});

test('両方が importance を変えた → updatedAt の新しい方', () => {
  const b = adhoc('a-1', { importance: 1 });
  let out = merge3(b, adhoc('a-1', { importance: 2, updatedAt: TL }), adhoc('a-1', { importance: 3, updatedAt: TR }));
  assert.equal(pick(out, 'a-1').importance, 3);
  assert.equal(out.textMerged, false);
  out = merge3(b, adhoc('a-1', { importance: 2, updatedAt: TR }), adhoc('a-1', { importance: 3, updatedAt: TL }));
  assert.equal(pick(out, 'a-1').importance, 2);
  assert.equal(pick(out, 'a-1').updatedAt, NOW);
});

test('両方が別の項目を変えた → それぞれ残す（文は付け足さない）', () => {
  const b = adhoc('a-1', { importance: 1, memo: '元の文' });
  const out = merge3(b, adhoc('a-1', { memo: 'localの文', updatedAt: TL }), adhoc('a-1', { importance: 3, updatedAt: TR }));
  const r = pick(out, 'a-1');
  assert.equal(r.memo, 'localの文');
  assert.equal(r.importance, 3);
  assert.equal(r.updatedAt, NOW);
  assert.equal(out.textMerged, false);
  // 古い方（local）だけが変えた項目も残る
  const out2 = merge3(b, adhoc('a-1', { importance: 2, updatedAt: TL }), adhoc('a-1', { memo: 'remoteの文', updatedAt: TR }));
  assert.equal(pick(out2, 'a-1').importance, 2);
  assert.equal(pick(out2, 'a-1').memo, 'remoteの文');
});

test('片方が削除、片方が memo を編集 → 削除を取り消して編集を残す', () => {
  let out = merge3(rec(), rec({ deleted: true, updatedAt: TR }), rec({ memo: '直した文', updatedAt: TL }));
  assert.equal(pick(out).deleted, false);
  assert.equal(pick(out).memo, '直した文');
  out = merge3(rec(), rec({ memo: '直した文', updatedAt: TL }), rec({ deleted: true, updatedAt: TR }));
  assert.equal(pick(out).deleted, false);
  assert.equal(pick(out).memo, '直した文');
  assert.equal(out.textMerged, false);
  // 両方が削除 → 削除のまま
  out = merge3(rec(), rec({ deleted: true, updatedAt: TL }), rec({ deleted: true, updatedAt: TR }));
  assert.equal(pick(out).deleted, true);
});

test('両方が新規（base に無い、同じ id e-t-03-2-01）→ 両方が変えた扱いで文を両方残す', () => {
  const l = rec({ memo: 'localの文', updatedAt: TL });
  const r = rec({ memo: 'remoteの文', updatedAt: TR });
  for (const base of [yearDoc([]), null]) {
    const out = mergeDocs(base, yearDoc([l]), yearDoc([r]), NOW);
    assert.equal(out.doc.entries.length, 1);
    assert.equal(pick(out).memo, 'remoteの文\n\n【別の端末の内容 2026-12-10 21:00】\nlocalの文');
    assert.equal(pick(out).updatedAt, NOW);
    assert.equal(out.textMerged, true);
  }
});

test('remote にだけある新規・local にだけある新規 → どちらも残る', () => {
  const base = yearDoc([rec()]);
  const out = mergeDocs(base, yearDoc([rec(), adhoc('a-local', { updatedAt: TL })]), yearDoc([rec(), adhoc('a-remote', { updatedAt: TR })]), NOW);
  assert.deepEqual(out.doc.entries.map(e => e.id), [ID, 'a-remote', 'a-local']);   // remote の並び → local にだけある物
  assert.equal(out.textMerged, false);
});

test('年ファイルの year・schema は remote の値', () => {
  const out = mergeDocs(yearDoc([]), yearDoc([], { schema: 1, year: 2026 }), yearDoc([], { schema: 2, year: 2027 }), NOW);
  assert.equal(out.doc.schema, 2);
  assert.equal(out.doc.year, 2027);
});

test('振り返りの text も統合する', () => {
  const rv = (text, updatedAt) => ({ id: 'rv-03', month: 3, text, updatedAt, deleted: false });
  const out = mergeDocs(yearDoc([], { reviews: [rv('元', T0)] }), yearDoc([], { reviews: [rv('local', TL)] }),
    yearDoc([], { reviews: [rv('remote', TR)] }), NOW);
  assert.equal(pick(out, 'rv-03', 'reviews').text, 'remote\n\n【別の端末の内容 2026-12-10 21:00】\nlocal');
  assert.equal(out.textMerged, true);
});

test('master：notes の text・reason は統合、カテゴリ・定例は新しい方', () => {
  const master = (notes, categories, templates) => ({ schema: 1, categories, templates, notes, holidayOverrides: [] });
  const note = patch => ({ id: 'n-1', kind: 'rule', text: '元の本文', reason: '元の理由', links: [], createdAt: T0, updatedAt: T0, deleted: false, ...patch });
  const cat = patch => ({ id: 'c1', name: '決算', order: 1, updatedAt: T0, deleted: false, ...patch });
  const tpl = patch => ({ id: 't-1', month: 3, week: 2, order: 1, title: 'SQ', impact: '元', importance: 2, active: true, updatedAt: T0, deleted: false, ...patch });
  const out = mergeDocs(
    master([note()], [cat()], [tpl()]),
    master([note({ text: 'local本文', reason: 'local理由', updatedAt: TL })], [cat({ name: '決算L', updatedAt: TL })], [tpl({ impact: 'local影響', updatedAt: TL })]),
    master([note({ text: 'remote本文', updatedAt: TR })], [cat({ name: '決算R', updatedAt: TR })], [tpl({ impact: 'remote影響', updatedAt: TR })]),
    NOW);
  const n = pick(out, 'n-1', 'notes');
  assert.equal(n.text, 'remote本文\n\n【別の端末の内容 2026-12-10 21:00】\nlocal本文');
  assert.equal(n.reason, 'local理由');                               // remote は reason を変えていない
  assert.equal(pick(out, 'c1', 'categories').name, '決算R');
  assert.equal(pick(out, 't-1', 'templates').impact, 'remote影響');   // 定例には文章の項目が無い
  assert.deepEqual(out.doc.holidayOverrides, []);
  assert.equal(out.textMerged, true);
});

test('渡した物を書き換えない', () => {
  const b = yearDoc([rec()]);
  const l = yearDoc([rec({ memo: 'localの文', updatedAt: TL })]);
  const r = yearDoc([rec({ memo: 'remoteの文', updatedAt: TR })]);
  const before = JSON.stringify([b, l, r]);
  const out = mergeDocs(b, l, r, NOW);
  assert.equal(JSON.stringify([b, l, r]), before);
  out.doc.entries[0].memo = 'x';
  assert.equal(JSON.stringify([b, l, r]), before);
});

test('銘柄：2台が同じ銘柄の「狙う理由」を書き換えた → 両方の文が残る。タグ（配列）は新しい方', () => {
  const master = stocks => ({ schema: 1, categories: [], templates: [], notes: [], holidayOverrides: [], stocks });
  const st = patch => ({ id: 's-1', code: '9999', name: '見本：架空工業', status: 'watch', priority: 2, reason: '元の理由', tags: ['見本'],
    rightsMonths: [3], price: null, priceDate: '', createdAt: T0, updatedAt: T0, deleted: false, ...patch });
  const out = mergeDocs(master([st()]),
    master([st({ reason: 'localの理由', tags: ['見本', '手元'], updatedAt: TL })]),
    master([st({ reason: 'remoteの理由', tags: ['見本', '別端末'], priority: 3, updatedAt: TR })]), NOW);
  const s = pick(out, 's-1', 'stocks');
  assert.equal(s.reason, 'remoteの理由\n\n【別の端末の内容 2026-12-10 21:00】\nlocalの理由');
  assert.deepEqual(s.tags, ['見本', '別端末']);
  assert.equal(s.priority, 3);
  assert.equal(out.textMerged, true);
});

test('銘柄のメモ：2台が同じメモの本文を書き換えた → 両方の文が残る', () => {
  const sn = patch => ({ id: 'sn-1', stockId: 's-1', date: '2026-12-10', text: '元のメモ', price: 2500, createdAt: T0, updatedAt: T0, deleted: false, ...patch });
  const out = mergeDocs(yearDoc([], { stockNotes: [sn()] }),
    yearDoc([], { stockNotes: [sn({ text: 'localのメモ', updatedAt: TL })] }),
    yearDoc([], { stockNotes: [sn({ text: 'remoteのメモ', updatedAt: TR })] }), NOW);
  assert.equal(pick(out, 'sn-1', 'stockNotes').text, 'remoteのメモ\n\n【別の端末の内容 2026-12-10 21:00】\nlocalのメモ');
  assert.equal(out.textMerged, true);
});
