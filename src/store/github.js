// GitHub の contents API で読み書きする保存先。通信先は https://api.github.com だけ
// Store = { list(dir), get(path), put(path, text, sha|null, message) }
// ・list はファイルだけを返す（フォルダは出さない）。フォルダが無ければ []、ファイルが無ければ get は null
// ・409・422＝conflict、401・403＝auth、fetch 自体の失敗＝network、ほか＝other
export class StoreError extends Error {
  constructor(kind, status = null, message = '') {
    super(message || `保存先のエラー（${kind}${status ? ` ${status}` : ''}）`);
    this.name = 'StoreError';
    this.kind = kind;
    this.status = status;
  }
}

export function b64encodeUtf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// GitHub が返す改行入りの base64 も読む
export function b64decodeUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

const GH_API = 'https://api.github.com';
const ghKind = status => (status === 409 || status === 422 ? 'conflict' : status === 401 || status === 403 ? 'auth' : 'other');

export function createGithubStore({ owner, repo, token, fetchFn = fetch }) {
  const encPath = p => String(p || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const urlOf = p => `${GH_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encPath(p)}`;
  const baseHeaders = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };

  async function call(p, method, extra = {}) {
    try {
      return await fetchFn(urlOf(p), { method, cache: 'no-store', ...extra, headers: { ...baseHeaders, ...(extra.headers || {}) } });
    } catch (e) {
      throw new StoreError('network', null, `通信できない（${e && e.message ? e.message : e}）`);
    }
  }
  async function readJson(res) {
    try {
      return await res.json();
    } catch {
      throw new StoreError('other', res.status, '応答を読めない');
    }
  }
  const failOf = res => new StoreError(ghKind(res.status), res.status, `GitHub の応答 ${res.status}`);

  return {
    async list(dir) {
      const res = await call(dir, 'GET');
      if (res.status === 404) return [];
      if (!res.ok) throw failOf(res);
      const j = await readJson(res);
      if (!Array.isArray(j)) return [];
      return j.filter(x => x && x.type === 'file').map(x => ({ name: x.name, path: x.path, sha: x.sha }));
    },
    async get(path) {
      const res = await call(path, 'GET');
      if (res.status === 404) return null;
      if (!res.ok) throw failOf(res);
      const j = await readJson(res);
      if (!j || Array.isArray(j) || j.type !== 'file') return null;
      // 1MB を超えるファイルは content が空で encoding が none になる（このツールのファイルはそこまで大きくならない）
      if (j.encoding !== 'base64' || typeof j.content !== 'string') throw new StoreError('other', res.status, `${path} が大きすぎて読めない`);
      try {
        return { sha: j.sha, text: b64decodeUtf8(j.content) };
      } catch {
        throw new StoreError('other', res.status, `${path} の中身を読めない`);
      }
    },
    async put(path, text, sha, message) {
      const payload = { message: String(message || '更新'), content: b64encodeUtf8(text) };
      if (sha) payload.sha = sha;
      const res = await call(path, 'PUT', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) throw failOf(res);
      const j = await readJson(res);
      if (!j || !j.content || !j.content.sha) throw new StoreError('other', res.status, '保存後の版（sha）が返らない');
      return { sha: j.content.sha };
    },
  };
}
