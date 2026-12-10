import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGithubStore, StoreError, b64encodeUtf8, b64decodeUtf8 } from '../src/store/github.js';
import { createLocalStore } from '../src/store/local.js';
import { createFakeGithub } from './fake-github.js';
import { memoryStorage } from './fixtures.js';

const TEXT = '日本語と絵文字😀\n改行';
const isKind = kind => e => e instanceof StoreError && e.kind === kind;

// 同じ試験を GitHub（模擬）とローカルの両方に当てる
for (const [name, make] of [
  ['github', () => createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn: createFakeGithub({ token: 'T' }).fetchFn })],
  ['local', () => createLocalStore(memoryStorage())]]) {
  test(`${name}：無いファイル・フォルダ → null・[]、書いて同じ文字が返る`, async () => {
    const s = make();
    assert.equal(await s.get('master.json'), null);
    assert.deepEqual(await s.list(''), []);
    assert.deepEqual(await s.list('years'), []);
    const { sha } = await s.put('master.json', TEXT, null, '初めて保存');
    assert.ok(typeof sha === 'string' && sha.length > 0);
    assert.deepEqual(await s.get('master.json'), { sha, text: TEXT });
    const r2 = await s.put('master.json', `${TEXT}2`, sha, '更新');
    assert.notEqual(r2.sha, sha);
    assert.deepEqual(await s.get('master.json'), { sha: r2.sha, text: `${TEXT}2` });
    assert.equal(await s.get('years/2030.json'), null);
  });

  test(`${name}：古い sha で put → conflict`, async () => {
    const s = make();
    const a = await s.put('years/2026.json', '{}', null, 'a');
    await s.put('years/2026.json', '{"x":1}', a.sha, 'b');
    await assert.rejects(s.put('years/2026.json', '{"x":2}', a.sha, 'c'), isKind('conflict'));
    await assert.rejects(s.put('years/2026.json', '{"x":2}', null, 'd'), isKind('conflict'));   // 既にあるのに sha 無し
    assert.equal((await s.get('years/2026.json')).text, '{"x":1}');
  });

  test(`${name}：一覧（ファイルだけ、name・path・sha）`, async () => {
    const s = make();
    await s.put('years/2027.json', 'b', null, 'm');
    await s.put('years/2026.json', 'a', null, 'm');
    await s.put('master.json', 'c', null, 'm');
    const ys = await s.list('years');
    assert.deepEqual(ys.map(x => [x.name, x.path]), [['2026.json', 'years/2026.json'], ['2027.json', 'years/2027.json']]);
    assert.equal(ys[0].sha, (await s.get('years/2026.json')).sha);
    assert.deepEqual((await s.list('')).map(x => x.name), ['master.json']);
    assert.deepEqual(await s.list('none'), []);
  });
}

test('github：鍵違い → auth、通信の失敗 → network、その他', async () => {
  const fake = createFakeGithub({ token: 'T' });
  const bad = createGithubStore({ owner: 'o', repo: 'r', token: 'X', fetchFn: fake.fetchFn });
  await assert.rejects(bad.get('master.json'), e => isKind('auth')(e) && e.status === 401);
  await assert.rejects(bad.list(''), isKind('auth'));
  await assert.rejects(bad.put('master.json', 'x', null, 'm'), isKind('auth'));
  assert.equal(fake.files.size, 0);
  const off = createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn: () => Promise.reject(new TypeError('Failed to fetch')) });
  await assert.rejects(off.get('master.json'), e => isKind('network')(e) && e.status === null);
  await assert.rejects(off.put('master.json', 'x', null, 'm'), isKind('network'));
  const status = code => createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn: async () => new Response('{}', { status: code }) });
  await assert.rejects(status(403).get('master.json'), e => isKind('auth')(e) && e.status === 403);
  await assert.rejects(status(409).put('master.json', 'x', 's', 'm'), e => isKind('conflict')(e) && e.status === 409);
  await assert.rejects(status(422).put('master.json', 'x', null, 'm'), e => isKind('conflict')(e) && e.status === 422);
  await assert.rejects(status(500).get('master.json'), e => isKind('other')(e) && e.status === 500);
});

test('github：送る宛先・ヘッダー・cache・本文', async () => {
  const fake = createFakeGithub({ token: 'T' });
  const sent = [];
  const s = createGithubStore({ owner: 'o', repo: 'r', token: 'T', fetchFn: (url, init) => { sent.push({ url, init }); return fake.fetchFn(url, init); } });
  await s.list('');
  await s.list('years');
  const { sha } = await s.put('years/2026.json', TEXT, null, '2026年3月 臨時イベントを追加');
  await s.put('years/2026.json', 'next', sha, '2回目');
  await s.get('years/2026.json');
  assert.deepEqual(sent.map(x => [x.init.method, x.url]), [
    ['GET', 'https://api.github.com/repos/o/r/contents/'],
    ['GET', 'https://api.github.com/repos/o/r/contents/years'],
    ['PUT', 'https://api.github.com/repos/o/r/contents/years/2026.json'],
    ['PUT', 'https://api.github.com/repos/o/r/contents/years/2026.json'],
    ['GET', 'https://api.github.com/repos/o/r/contents/years/2026.json']]);
  for (const { init } of sent) {
    const h = new Headers(init.headers);
    assert.equal(h.get('authorization'), 'Bearer T');
    assert.equal(h.get('accept'), 'application/vnd.github+json');
    assert.equal(h.get('x-github-api-version'), '2022-11-28');
    assert.equal(init.cache, 'no-store');
  }
  const first = JSON.parse(sent[2].init.body);
  assert.deepEqual(Object.keys(first).sort(), ['content', 'message']);   // 新規は sha を送らない
  assert.equal(first.message, '2026年3月 臨時イベントを追加');
  assert.equal(Buffer.from(first.content, 'base64').toString('utf8'), TEXT);
  assert.equal(JSON.parse(sent[3].init.body).sha, sha);
  assert.ok(sent.every(x => x.url.startsWith('https://api.github.com/')));
});

test('base64（UTF-8・改行入り・大きい文字列）', () => {
  assert.equal(b64encodeUtf8(TEXT), Buffer.from(TEXT, 'utf8').toString('base64'));
  assert.equal(b64decodeUtf8(Buffer.from(TEXT, 'utf8').toString('base64').replace(/.{1,10}/g, '$&\n')), TEXT);
  assert.equal(b64decodeUtf8(b64encodeUtf8('')), '');
  const big = '月イベント😀,"x"\n'.repeat(20000);
  assert.equal(b64encodeUtf8(big), Buffer.from(big, 'utf8').toString('base64'));
  assert.equal(b64decodeUtf8(b64encodeUtf8(big)), big);
});

test('local：キー kc.local:<path>、ほかのキーは一覧に出さない、書けなければ other', async () => {
  const st = memoryStorage({ 'kc.cache.v1': '{}', other: 'x' });
  const s = createLocalStore(st);
  const { sha } = await s.put('master.json', 'c', null, 'm');
  assert.deepEqual(JSON.parse(st.getItem('kc.local:master.json')), { sha, text: 'c' });
  assert.deepEqual((await s.list('')).map(x => x.path), ['master.json']);
  const full = { ...memoryStorage(), setItem: () => { throw new Error('QuotaExceededError'); } };
  await assert.rejects(createLocalStore(full).put('master.json', 'x', null, 'm'), isKind('other'));
});
