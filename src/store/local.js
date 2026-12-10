// 端末の中だけに保存する保存先（ローカル保存モード・試験用）。GitHub と同じ Store の形
// キー kc.local:<path> に {sha, text}。sha は書くたびに変え、合わなければ conflict（ローカルでもぶつかりを試せる）
import { newId } from '../core/util.js';
import { StoreError } from './github.js';

const LOCAL_PREFIX = 'kc.local:';

export function createLocalStore(storage) {
  const readOne = path => {
    const raw = storage.getItem(LOCAL_PREFIX + path);
    if (raw == null) return null;
    try {
      const v = JSON.parse(raw);
      return v && typeof v.sha === 'string' && typeof v.text === 'string' ? v : null;
    } catch {
      return null;
    }
  };
  const allPaths = () => {
    const out = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(LOCAL_PREFIX)) out.push(k.slice(LOCAL_PREFIX.length));
    }
    return out;
  };

  return {
    async list(dir) {
      const pre = dir ? `${String(dir).replace(/\/+$/, '')}/` : '';
      return allPaths().filter(p => p.startsWith(pre) && !p.slice(pre.length).includes('/')).sort()
        .map(p => ({ name: p.slice(pre.length), path: p, sha: (readOne(p) || {}).sha }))
        .filter(x => x.sha);
    },
    async get(path) {
      const v = readOne(path);
      return v ? { sha: v.sha, text: v.text } : null;
    },
    async put(path, text, sha) {
      const cur = readOne(path);
      if ((cur ? cur.sha : null) !== (sha || null)) throw new StoreError('conflict', 409, `${path} の版が合わない`);
      let next = newId('l');
      while (cur && next === cur.sha) next = newId('l');
      try {
        storage.setItem(LOCAL_PREFIX + path, JSON.stringify({ sha: next, text: String(text) }));
      } catch (e) {
        throw new StoreError('other', null, `端末に保存できない（${e && e.message ? e.message : e}）`);
      }
      return { sha: next };
    },
  };
}
