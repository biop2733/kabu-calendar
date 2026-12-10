import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync } from '../src/store/sync.js';
import { createGithubStore } from '../src/store/github.js';
import { emptyYear } from '../src/core/model.js';
import { createFakeGithub } from './fake-github.js';
import { sampleDb, memoryStorage, SQ_TITLE } from './fixtures.js';

// 時計とタイマーは手で進める（実際には待たない）
function fakeClock(startIso = '2026-12-10T03:00:00.000Z') {
  let t = Date.parse(startIso);
  let seq = 0;
  const timers = new Map();
  return {
    now: () => new Date(t).toISOString(),
    setTimer: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; },
    clearTimer: id => { timers.delete(id); },
    timers: () => timers.size,
    async tick(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        await due[1].fn();
      }
      t = end;
    },
  };
}
// Promise の続きを流しきる（実時間の待ちではない）
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };

const Y26 = 'years/2026.json';
const L_SQ = '2026年3月 メジャーSQ のメモを更新';
const L_FOMC = '2026年3月 FOMC のメモを更新';
const L_ADD = '2026年3月 臨時イベントを追加';
const json = doc => `${JSON.stringify(doc, null, 2)}\n`;
const sqRec = memo => ({ id: 'e-t-03-2-01', templateId: 't-03-2-01', date: '', title: SQ_TITLE, memo, deleted: false });
const fomcRec = memo => ({ ...sampleDb().years[2026].entries[0], memo });
const adhocRec = id => ({ id, templateId: null, date: '2026-03-05', title: '見本：臨時', month: 3, week: 1, dateText: '', categoryId: 'c7',
  impact: '', importance: 1, memo: '', deleted: false });

function seeded() {
  const db = sampleDb();
  const fake = createFakeGithub({ token: 'T' });
  fake.writeExternal('master.json', json(db.master));
  fake.writeExternal(Y26, json(db.years[2026]));
  fake.writeExternal('years/2027.json', json(emptyYear(2027)));
  return fake;
}
const gh = (fake, token = 'T') => createGithubStore({ owner: 'o', repo: 'r', token, fetchFn: fake.fetchFn });
const fileGets = fake => fake.log.filter(x => x.method === 'GET' && x.path.endsWith('.json'));
const puts = fake => fake.log.filter(x => x.method === 'PUT');
const fileDoc = (fake, path) => JSON.parse(fake.files.get(path).text);
const entryIn = (doc, id) => doc.entries.find(e => e.id === id);

function setup({ fake = seeded(), storage = memoryStorage(), clock = fakeClock(), store } = {}) {
  let changes = 0;
  const sync = createSync({ store: store || gh(fake), storage, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    onChange: () => { changes++; } });
  return { fake, storage, clock, sync, changes: () => changes };
}

test('refresh で master と years/2026・2027 を読む。sha が同じなら get しない', async () => {
  const { fake, storage, sync, changes } = setup();
  assert.equal(sync.loadCached(), false);
  await sync.refresh();
  assert.equal(sync.db.master.templates.length, 8);
  assert.deepEqual(Object.keys(sync.db.years).sort(), ['2026', '2027']);
  assert.equal(sync.db.years[2026].entries.length, 4);
  assert.deepEqual(fileGets(fake).map(x => x.path).sort(), ['master.json', 'years/2026.json', 'years/2027.json']);
  await sync.refresh();
  assert.equal(fileGets(fake).length, 3);
  // 他の端末が 2027 だけ変えた → 2027 だけ取り直す
  fake.writeExternal('years/2027.json', json({ ...emptyYear(2027), reviews: [{ id: 'rv-01', month: 1, text: '見本', updatedAt: 'x', deleted: false }] }));
  await sync.refresh();
  assert.deepEqual(fileGets(fake).slice(3).map(x => x.path), ['years/2027.json']);
  assert.equal(sync.db.years[2027].reviews.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('kc.cache.v1'))).sort(), ['master.json', 'years/2026.json', 'years/2027.json']);
  assert.deepEqual(sync.status(), { state: 'saved', pending: 0, lastError: null, merged: false });
  assert.ok(changes() > 0);
  assert.equal(puts(fake).length, 0);
});

test('edit → すぐ未保存・控えに書く → 1500ms 後に保存', async () => {
  const { fake, storage, clock, sync } = setup();
  await sync.refresh();
  const rec = sync.edit(Y26, 'entries', sqRec('メモ1'), L_SQ);
  assert.equal(rec.updatedAt, '2026-12-10T03:00:00.000Z');
  assert.equal(sync.status().state, 'unsaved');
  assert.equal(sync.status().pending, 1);
  assert.equal(entryIn(sync.db.years[2026], 'e-t-03-2-01').memo, 'メモ1');
  const pend = JSON.parse(storage.getItem('kc.pending.v1'));
  assert.deepEqual(pend[Y26].labels, [L_SQ]);
  assert.equal(entryIn(pend[Y26].doc, 'e-t-03-2-01').memo, 'メモ1');
  await clock.tick(1499);
  assert.equal(puts(fake).length, 0);
  await clock.tick(1);
  assert.equal(puts(fake).length, 1);
  assert.equal(puts(fake)[0].message, L_SQ);
  assert.deepEqual(sync.status(), { state: 'saved', pending: 0, lastError: null, merged: false });
  assert.equal(storage.getItem('kc.pending.v1'), null);
  const text = fake.files.get(Y26).text;
  assert.equal(text, json(JSON.parse(text)));                         // 2スペースで字下げ＋末尾の改行
  assert.equal(entryIn(JSON.parse(text), 'e-t-03-2-01').memo, 'メモ1');
  assert.equal(JSON.parse(text).entries.length, 5);
  await sync.refresh();                                               // 保存した版の sha を覚えている
  assert.equal(fileGets(fake).length, 3);
});

test('1500ms 以内に3回 edit → put 1回（ほか n件）、同じ label は重ねない、ファイルごとに1コミット', async () => {
  const { fake, clock, sync } = setup();
  await sync.refresh();
  sync.edit(Y26, 'entries', sqRec('メ'), L_SQ);
  await clock.tick(500);
  sync.edit(Y26, 'entries', fomcRec('据え置き'), L_FOMC);
  await clock.tick(1000);
  sync.edit(Y26, 'entries', adhocRec('a-new-0001'), L_ADD);
  assert.equal(sync.status().pending, 3);
  await clock.tick(1499);
  assert.equal(puts(fake).length, 0);
  await clock.tick(1);
  assert.deepEqual(puts(fake).map(x => x.message), ['2026年3月 メジャーSQ のメモを更新 ほか2件']);
  // 同じ記録を打ち続けても label は1つ
  for (const m of ['メ', 'メモ', 'メモ2']) { sync.edit(Y26, 'entries', sqRec(m), L_SQ); await clock.tick(300); }
  assert.equal(sync.status().pending, 1);
  await clock.tick(1500);
  assert.equal(puts(fake).at(-1).message, L_SQ);
  assert.equal(entryIn(fileDoc(fake, Y26), 'e-t-03-2-01').memo, 'メモ2');
  // 2つのファイル → 1ファイル1コミット
  sync.edit(Y26, 'entries', sqRec('メモ3'), L_SQ);
  sync.edit('master.json', 'notes', { id: 'n-new', kind: 'rule', text: '見本：損切りは機械的に', reason: '', links: [], createdAt: clock.now(), deleted: false },
    'ルール「見本：損切りは機械的に」を追加');
  await clock.tick(1500);
  assert.deepEqual(puts(fake).slice(-2).map(x => [x.path, x.message]).sort(), [
    ['master.json', 'ルール「見本：損切りは機械的に」を追加'], [Y26, L_SQ]]);
  assert.equal(sync.status().state, 'saved');
});

test('ぶつかったら統合して保存し直す', async () => {
  const { fake, clock, sync } = setup();
  await sync.refresh();
  // 他の端末が先に同じ記録の memo を変え、臨時も1件足して保存
  const other = fileDoc(fake, Y26);
  Object.assign(entryIn(other, 'e-t-03-3-01'), { memo: '他の端末の文', updatedAt: '2026-12-10T02:00:00.000Z' });
  other.entries.push({ ...adhocRec('a-other-0001'), updatedAt: '2026-12-10T02:00:00.000Z' });
  fake.writeExternal(Y26, json(other));
  sync.edit(Y26, 'entries', fomcRec('この端末の文'), L_FOMC);
  await clock.tick(1500);
  assert.equal(puts(fake).length, 2);                                 // 1回目は古い sha で断られ、統合して保存し直す
  const saved = fileDoc(fake, Y26);
  assert.equal(entryIn(saved, 'e-t-03-3-01').memo, 'この端末の文\n\n【別の端末の内容 2026-12-10 11:00】\n他の端末の文');
  assert.ok(entryIn(saved, 'a-other-0001'));
  assert.equal(entryIn(sync.db.years[2026], 'e-t-03-3-01').memo, entryIn(saved, 'e-t-03-3-01').memo);
  assert.deepEqual(sync.status(), { state: 'saved', pending: 0, lastError: null, merged: true });
  sync.ackMerged();
  assert.equal(sync.status().merged, false);
});

test('401 のあと鍵を替えて保存（オフラインのまま入力を続けても残る）', async () => {
  const { fake, storage, clock, sync } = setup();
  await sync.refresh();
  sync.setStore(gh(fake, 'EXPIRED'));
  sync.edit(Y26, 'entries', sqRec('鍵切れ中の文'), L_SQ);
  await clock.tick(1500);
  let st = sync.status();
  assert.deepEqual([st.state, st.lastError, st.pending], ['unsaved', 'auth', 1]);
  assert.ok(JSON.parse(storage.getItem('kc.pending.v1'))[Y26]);
  // 回線が切れたまま入力を続ける
  sync.setStore(createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn: () => Promise.reject(new TypeError('Failed to fetch')) }));
  sync.edit(Y26, 'entries', fomcRec('オフラインの文'), L_FOMC);
  await clock.tick(1500);
  st = sync.status();
  assert.deepEqual([st.state, st.lastError, st.pending], ['unsaved', 'network', 2]);
  assert.deepEqual(JSON.parse(storage.getItem('kc.pending.v1'))[Y26].labels, [L_SQ, L_FOMC]);
  assert.equal(entryIn(fileDoc(fake, Y26), 'e-t-03-3-01').memo, '見本：据え置き。発表の翌日に反発');   // まだ保存されていない
  sync.setStore(gh(fake));
  await sync.flush();
  assert.deepEqual(sync.status(), { state: 'saved', pending: 0, lastError: null, merged: false });
  const saved = fileDoc(fake, Y26);
  assert.equal(entryIn(saved, 'e-t-03-2-01').memo, '鍵切れ中の文');
  assert.equal(entryIn(saved, 'e-t-03-3-01').memo, 'オフラインの文');
  assert.equal(puts(fake).at(-1).message, `${L_SQ} ほか1件`);
});

test('再起動で未保存分を戻す', async () => {
  const fake = seeded();
  const storage = memoryStorage();
  const a = setup({ fake, storage });
  await a.sync.refresh();
  a.sync.edit(Y26, 'entries', sqRec('閉じる直前の文'), L_SQ);
  assert.equal(a.clock.timers(), 1);                                  // タイマー前にタブを閉じた（a の時計は進めない）
  const b = setup({ fake, storage, clock: fakeClock('2026-12-10T05:00:00.000Z') });
  assert.equal(b.sync.loadCached(), true);
  assert.equal(entryIn(b.sync.db.years[2026], 'e-t-03-2-01').memo, '閉じる直前の文');   // 開いてすぐ控えから出る
  assert.equal(b.sync.db.master.templates.length, 8);
  assert.equal(b.sync.status().state, 'unsaved');
  await b.sync.refresh();
  assert.equal(puts(fake).length, 1);
  assert.equal(puts(fake)[0].message, L_SQ);
  assert.equal(entryIn(fileDoc(fake, Y26), 'e-t-03-2-01').memo, '閉じる直前の文');
  assert.equal(b.sync.status().state, 'saved');
  assert.equal(storage.getItem('kc.pending.v1'), null);
});

test('再起動で未保存分を戻す（閉じているあいだに他の端末が保存していた）', async () => {
  const fake = seeded();
  const storage = memoryStorage();
  const a = setup({ fake, storage });
  await a.sync.refresh();
  a.sync.edit(Y26, 'entries', sqRec('閉じる直前の文'), L_SQ);
  const other = fileDoc(fake, Y26);
  Object.assign(entryIn(other, 'e-t-03-3-01'), { memo: '他の端末の文', updatedAt: '2026-12-10T04:00:00.000Z' });
  fake.writeExternal(Y26, json(other));
  const b = setup({ fake, storage, clock: fakeClock('2026-12-10T05:00:00.000Z') });
  assert.equal(b.sync.loadCached(), true);
  await b.sync.refresh();
  const saved = fileDoc(fake, Y26);
  assert.equal(entryIn(saved, 'e-t-03-2-01').memo, '閉じる直前の文');
  assert.equal(entryIn(saved, 'e-t-03-3-01').memo, '他の端末の文');
  assert.equal(puts(fake).length, 1);                                 // 読み直しの時点で統合したので、ぶつからない
  assert.equal(b.sync.status().state, 'saved');
});

test('まだ無い年 years/2028.json に edit → sha null で put', async () => {
  const { fake, clock, sync } = setup();
  await sync.refresh();
  sync.edit('years/2028.json', 'reviews', { id: 'rv-01', month: 1, text: '見本：2028年の文', deleted: false }, '2028年1月 振り返りを更新');
  assert.deepEqual([sync.db.years[2028].year, sync.db.years[2028].schema], [2028, 1]);
  await clock.tick(1500);
  const p = puts(fake).at(-1);
  assert.equal(p.path, 'years/2028.json');
  assert.equal(p.sha, null);
  const doc = fileDoc(fake, 'years/2028.json');
  assert.deepEqual([doc.schema, doc.year, doc.entries, doc.reviews.map(r => r.text)], [1, 2028, [], ['見本：2028年の文']]);
  assert.equal(sync.status().state, 'saved');
  assert.throws(() => sync.edit('../x.json', 'entries', {}, 'x'));
});

test('同じファイルの保存は同時に1つまで（保存中に来た edit は次の保存に回す）', async () => {
  const fake = seeded();
  let release = null;
  let gate = null;
  let putting = 0;
  let maxPutting = 0;
  const fetchFn = async (url, init) => {
    if (init.method === 'PUT') {
      putting++;
      maxPutting = Math.max(maxPutting, putting);
      if (gate) await gate;
      try { return await fake.fetchFn(url, init); } finally { putting--; }
    }
    return fake.fetchFn(url, init);
  };
  const { clock, sync } = setup({ fake, store: createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn }) });
  await sync.refresh();
  gate = new Promise(r => { release = r; });
  sync.edit(Y26, 'entries', sqRec('1回目の文'), L_SQ);
  const ticking = clock.tick(1500);
  await settle();
  assert.equal(sync.status().state, 'saving');
  sync.edit(Y26, 'entries', fomcRec('保存中に書いた文'), L_FOMC);
  assert.equal(entryIn(sync.db.years[2026], 'e-t-03-3-01').memo, '保存中に書いた文');
  const flushing = sync.flush();
  await settle();
  assert.equal(putting, 1);
  gate = null;
  release();
  await ticking;
  await flushing;
  assert.equal(maxPutting, 1);
  assert.deepEqual(puts(fake).map(x => x.message), [L_SQ, L_FOMC]);
  const saved = fileDoc(fake, Y26);
  assert.equal(entryIn(saved, 'e-t-03-2-01').memo, '1回目の文');
  assert.equal(entryIn(saved, 'e-t-03-3-01').memo, '保存中に書いた文');
  assert.deepEqual(sync.status(), { state: 'saved', pending: 0, lastError: null, merged: false });
});

test('読めないとき・控えが壊れているとき', async () => {
  const { sync } = setup({ store: createGithubStore({ owner: 'o', repo: 'r', token: 'X', fetchFn: seeded().fetchFn }) });
  await sync.refresh();                                               // 投げずに lastError に出す
  assert.equal(sync.status().lastError, 'auth');
  const broken = setup({ storage: memoryStorage({ 'kc.cache.v1': '{壊れた', 'kc.pending.v1': 'null' }) });
  assert.equal(broken.sync.loadCached(), false);
  assert.equal(broken.sync.db.master.templates.length, 0);
});
