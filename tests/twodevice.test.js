// 2台の端末（別々の控え・別々の時計）で同じ模擬 GitHub を読み書きする（流川の検証から取り込み）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync } from '../src/store/sync.js';
import { createGithubStore } from '../src/store/github.js';
import { emptyYear, upsertTemplateEntry } from '../src/core/model.js';
import { createFakeGithub } from './fake-github.js';
import { sampleDb, memoryStorage } from './fixtures.js';

const json = d => `${JSON.stringify(d, null, 2)}\n`;
const Y = 'years/2026.json';
function clockAt(iso) {
  let t = Date.parse(iso); let seq = 0; const timers = new Map();
  return { now: () => new Date(t).toISOString(), set(iso2) { t = Date.parse(iso2); },
    setTimer: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; }, clearTimer: id => timers.delete(id),
    async tick(ms) { const end = t + ms; for (;;) { const d = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!d) break; timers.delete(d[0]); t = d[1].at; await d[1].fn(); } t = end; } };
}
function world() {
  const db = sampleDb(); const fake = createFakeGithub({ token: 'T' });
  fake.writeExternal('master.json', json(db.master)); fake.writeExternal(Y, json(db.years[2026]));
  return fake;
}
function dev(fake, iso, storage = memoryStorage(), token = 'T') {
  const clock = clockAt(iso);
  const mk = tok => createGithubStore({ owner: 'o', repo: 'r', token: tok, fetchFn: fake.fetchFn });
  const sync = createSync({ store: mk(token), storage, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  return { sync, clock, storage, mk };
}
const remote = (fake, p = Y) => JSON.parse(fake.files.get(p).text);
const ent = (doc, id) => doc.entries.find(e => e.id === id);
const cur = (d, id) => ent(d.sync.db.years[2026], id);

test('表1行目：片方だけが変えたレコード（別々のレコード）', async () => {
  const f = world(); const A = dev(f, '2026-12-10T01:00:00Z'); const B = dev(f, '2026-12-10T01:00:00Z');
  await A.sync.refresh(); await B.sync.refresh();
  A.sync.edit(Y, 'entries', { ...cur(A, 'e-t-03-3-01'), memo: 'A の文' }, 'a');
  B.clock.set('2026-12-10T01:00:01Z');
  B.sync.edit(Y, 'entries', { ...cur(B, 'a-sample01-0001'), importance: 3 }, 'b');
  await B.clock.tick(1500); await A.clock.tick(1500);
  const r = remote(f);
  assert.equal(ent(r, 'e-t-03-3-01').memo, 'A の文');
  assert.equal(ent(r, 'a-sample01-0001').importance, 3);
  assert.equal(A.sync.status().merged, false);
  await B.sync.refresh();
  assert.equal(cur(B, 'e-t-03-3-01').memo, 'A の文');
});

test('表2行目：同じレコードの memo を両方が変えた（B が先に保存、A の方が新しい）', async () => {
  const f = world(); const A = dev(f, '2026-12-10T01:00:00Z'); const B = dev(f, '2026-12-10T00:59:00Z');
  await A.sync.refresh(); await B.sync.refresh();
  B.sync.edit(Y, 'entries', { ...cur(B, 'e-t-03-3-01'), memo: 'B の文' }, 'b'); await B.clock.tick(1500);
  A.sync.edit(Y, 'entries', { ...cur(A, 'e-t-03-3-01'), memo: 'A の文' }, 'a'); await A.clock.tick(1500);
  const m = ent(remote(f), 'e-t-03-3-01').memo;
  assert.equal(m, 'A の文\n\n【別の端末の内容 2026-12-10 09:59】\nB の文');
  assert.equal(A.sync.status().merged, true);
  assert.equal(A.sync.status().state, 'saved');
});

test('表2行目：逆（A が古い方）→ B の文が本文', async () => {
  const f = world(); const A = dev(f, '2026-12-10T00:58:00Z'); const B = dev(f, '2026-12-10T00:59:00Z');
  await A.sync.refresh(); await B.sync.refresh();
  A.sync.edit(Y, 'entries', { ...cur(A, 'e-t-03-3-01'), memo: 'A の文' }, 'a');   // A が先に書いたが保存は後
  B.sync.edit(Y, 'entries', { ...cur(B, 'e-t-03-3-01'), memo: 'B の文' }, 'b'); await B.clock.tick(1500);
  await A.clock.tick(1500);
  assert.equal(ent(remote(f), 'e-t-03-3-01').memo, 'B の文\n\n【別の端末の内容 2026-12-10 09:58】\nA の文');
});

test('表3行目：同じ臨時の importance を両方が変えた → 新しい方', async () => {
  for (const [ta, tb, want] of [['2026-12-10T01:00:00Z', '2026-12-10T00:59:00Z', 1], ['2026-12-10T00:58:00Z', '2026-12-10T00:59:00Z', 3]]) {
    const f = world(); const A = dev(f, ta); const B = dev(f, tb);
    await A.sync.refresh(); await B.sync.refresh();
    B.sync.edit(Y, 'entries', { ...cur(B, 'a-sample01-0001'), importance: 3 }, 'b'); await B.clock.tick(1500);
    A.sync.edit(Y, 'entries', { ...cur(A, 'a-sample01-0001'), importance: 1 }, 'a'); await A.clock.tick(1500);
    assert.equal(ent(remote(f), 'a-sample01-0001').importance, want, `${ta} vs ${tb}`);
  }
});

test('表4行目：削除と編集（両方の順序）→ 編集が残り削除が取り消される', async () => {
  for (const order of ['delFirst', 'editFirst']) {
    const f = world(); const A = dev(f, '2026-12-10T01:00:00Z'); const B = dev(f, '2026-12-10T01:00:00Z');
    await A.sync.refresh(); await B.sync.refresh();
    const del = async () => { A.sync.edit(Y, 'entries', { ...cur(A, 'a-sample01-0001'), deleted: true }, 'del'); await A.clock.tick(1500); };
    const ed = async () => { B.sync.edit(Y, 'entries', { ...cur(B, 'a-sample01-0001'), memo: 'B の追記' }, 'ed'); await B.clock.tick(1500); };
    if (order === 'delFirst') { await del(); await ed(); } else { await ed(); await del(); }
    const e = ent(remote(f), 'a-sample01-0001');
    assert.equal(e.deleted, false, order); assert.equal(e.memo, 'B の追記', order);
  }
});

test('気を付ける点3：2台が同じ定例に初めてメモ（年ファイル無し・2028）→ 1件・両方の文', async () => {
  const f = world(); const A = dev(f, '2026-12-10T01:00:00Z'); const B = dev(f, '2026-12-10T01:00:01Z');
  await A.sync.refresh(); await B.sync.refresh();
  const t = sampleDb().master.templates[2];
  const mk = memo => upsertTemplateEntry({ entries: [] }, t, { memo });
  A.sync.edit('years/2028.json', 'entries', mk('A 初'), 'a'); B.sync.edit('years/2028.json', 'entries', mk('B 初'), 'b');
  await A.clock.tick(1500); await B.clock.tick(1500);
  const r = remote(f, 'years/2028.json');
  assert.equal(r.entries.length, 1); assert.equal(r.year, 2028);
  assert.match(r.entries[0].memo, /B 初[\s\S]*【別の端末の内容[^】]*】\nA 初/);
});

test('気を付ける点2：A が 401 中に入力→B が同じファイルを保存→A が鍵を替えて保存', async () => {
  const f = world(); const st = memoryStorage(); const A = dev(f, '2026-12-10T01:00:00Z', st); const B = dev(f, '2026-12-10T01:00:00Z');
  await A.sync.refresh(); await B.sync.refresh();
  A.sync.setStore(A.mk('OLD'));
  A.sync.edit(Y, 'entries', { ...cur(A, 'e-t-03-3-01'), memo: 'A 鍵切れ中' }, 'a'); await A.clock.tick(1500);
  assert.deepEqual([A.sync.status().state, A.sync.status().lastError], ['unsaved', 'auth']);
  B.clock.set('2026-12-10T01:01:00Z');
  B.sync.edit(Y, 'entries', { ...cur(B, 'a-sample01-0001'), memo: 'B 別記録' }, 'b'); await B.clock.tick(1500);
  // A をいったん閉じて開き直す（控えだけ）→ 鍵を替える
  const A2 = dev(f, '2026-12-10T02:00:00Z', st, 'NEW?');
  A2.sync.loadCached(); A2.sync.setStore(A2.mk('T')); await A2.sync.refresh();
  const r = remote(f);
  assert.equal(ent(r, 'e-t-03-3-01').memo, 'A 鍵切れ中'); assert.equal(ent(r, 'a-sample01-0001').memo, 'B 別記録');
  assert.equal(A2.sync.status().state, 'saved');
});

test('気を付ける点1：1.5秒以内に閉じた→他端末が同じ memo を保存→開き直すと両方残る', async () => {
  const f = world(); const st = memoryStorage(); const A = dev(f, '2026-12-10T01:00:00Z', st); const B = dev(f, '2026-12-10T01:00:30Z');
  await A.sync.refresh(); await B.sync.refresh();
  A.sync.edit(Y, 'entries', { ...cur(A, 'e-t-03-3-01'), memo: 'A 閉じる直前' }, 'a');   // タイマー前に閉じる
  B.sync.edit(Y, 'entries', { ...cur(B, 'e-t-03-3-01'), memo: 'B の文' }, 'b'); await B.clock.tick(1500);
  const A2 = dev(f, '2026-12-10T03:00:00Z', st); A2.sync.loadCached(); await A2.sync.refresh();
  const m = ent(remote(f), 'e-t-03-3-01').memo;
  assert.match(m, /A 閉じる直前/); assert.match(m, /B の文/);
});

// 画面は欄の値をそのまま memo 全体として保存する。統合のあと欄をデータの値で差し替えてから打ち続ければ、両方の文が残る
// （差し替えないと、次の1打で欄の古い値が memo 全体を置き換え、もう一方の文が消える。画面側は tools/uicheck/checks/external.mjs）
test('UI 相当：統合のあと欄をデータの値で差し替えてから打ち続けると、両方の文が残る', async () => {
  const f = world(); const A = dev(f, '2026-12-10T01:00:00Z'); const B = dev(f, '2026-12-10T00:59:00Z');
  await A.sync.refresh(); await B.sync.refresh();
  B.sync.edit(Y, 'entries', { ...cur(B, 'e-t-03-3-01'), memo: 'B の文' }, 'b'); await B.clock.tick(1500);
  let textarea = 'A の文';
  const t = sampleDb().master.templates[3];
  const saveEntry = () => { const found = cur(A, 'e-t-03-3-01'); const e = upsertTemplateEntry({ entries: found ? [JSON.parse(JSON.stringify(found))] : [] }, t, { memo: textarea }); A.sync.edit(Y, 'entries', e, 'a'); };
  saveEntry(); await A.clock.tick(1500);
  assert.match(ent(remote(f), 'e-t-03-3-01').memo, /B の文/);   // 統合直後は両方ある
  textarea = cur(A, 'e-t-03-3-01').memo;   // 欄はデータの中身を映す（入力中でも差し替える）
  assert.match(textarea, /^A の文\n\n【別の端末の内容[^】]*】\nB の文$/);
  textarea = textarea.replace('A の文', 'A の文。追記');   // カーソルは「A の文」の後ろのまま
  saveEntry(); await A.clock.tick(1500);
  const after = ent(remote(f), 'e-t-03-3-01').memo;
  assert.match(after, /^A の文。追記\n\n【別の端末の内容[^】]*】\nB の文$/);
});
