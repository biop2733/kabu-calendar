// 模擬 GitHub（contents API の読み・一覧・書き込みだけ）。本物の GitHub には一切つながない
// createFakeGithub({ token }) → { fetchFn, files, writeExternal, log }
// - files：Map<path, {sha, text}>。sha は git と同じ blob の sha1（同じ中身なら同じ sha）
// - writeExternal(path, text)：「他の端末が先に保存した」を再現する
// - log：届いた要求 { method, path, url, init, message?, text?, sha? }
import { createHash } from 'node:crypto';

const FAKE_ORIGIN = 'https://api.github.com';
const blobSha = text => createHash('sha1').update(`blob ${Buffer.byteLength(text, 'utf8')}\0`).update(text, 'utf8').digest('hex');
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
// GitHub は base64 を 60 文字ごとに改行して返す
const wrap60 = s => s.replace(/.{1,60}/g, '$&\n');

export function createFakeGithub({ token, owner = 'o', repo = 'r' } = {}) {
  const files = new Map();
  const log = [];
  const write = (path, text) => {
    const sha = blobSha(text);
    files.set(path, { sha, text });
    return sha;
  };
  const fileInfo = (path, f) => ({ type: 'file', name: path.split('/').pop(), path, sha: f.sha, size: Buffer.byteLength(f.text, 'utf8') });

  async function fetchFn(url, init = {}) {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = `/repos/${owner}/${repo}/contents`;
    if (u.origin !== FAKE_ORIGIN || !(u.pathname === prefix || u.pathname.startsWith(`${prefix}/`))) return reply(404, { message: 'Not Found' });
    const path = decodeURIComponent(u.pathname.slice(prefix.length)).replace(/^\/+|\/+$/g, '');
    const entry = { method, path, url: String(url), init };
    log.push(entry);
    if (new Headers(init.headers).get('authorization') !== `Bearer ${token}`) return reply(401, { message: 'Bad credentials' });

    if (method === 'GET') {
      const f = files.get(path);
      if (f) return reply(200, { ...fileInfo(path, f), encoding: 'base64', content: wrap60(Buffer.from(f.text, 'utf8').toString('base64')) });
      const pre = path ? `${path}/` : '';
      const items = new Map();
      for (const [p, g] of files) {
        if (!p.startsWith(pre)) continue;
        const rest = p.slice(pre.length);
        const name = rest.split('/')[0];
        items.set(name, rest.includes('/') ? { type: 'dir', name, path: pre + name, sha: blobSha(`dir:${pre}${name}`) } : fileInfo(p, g));
      }
      if (!items.size) return reply(404, { message: 'Not Found' });
      return reply(200, [...items.values()].sort((a, b) => (a.name < b.name ? -1 : 1)));
    }

    if (method === 'PUT') {
      const body = JSON.parse(init.body);
      entry.message = body.message;
      entry.text = Buffer.from(body.content, 'base64').toString('utf8');
      entry.sha = body.sha ?? null;
      const cur = files.get(path);
      if (cur && !body.sha) return reply(422, { message: 'Invalid request. "sha" wasn\'t supplied.' });
      if (cur && body.sha !== cur.sha) return reply(409, { message: `${path} does not match ${body.sha}` });
      if (!cur && body.sha) return reply(422, { message: 'sha does not match' });
      write(path, entry.text);
      return reply(cur ? 200 : 201, { content: fileInfo(path, files.get(path)), commit: { sha: blobSha(`commit:${log.length}`), message: body.message } });
    }
    return reply(405, { message: 'Method Not Allowed' });
  }

  return { fetchFn, files, log, writeExternal: (path, text) => write(path, text) };
}
