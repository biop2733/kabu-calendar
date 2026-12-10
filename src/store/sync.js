// 同期：端末の控え（localStorage）と保存先（GitHub／ローカル）のあいだを取り持つ。設計書 7 章
// ・入力はすぐ控え（kc.pending.v1）に書き、入力が止まって 1500ms 後に保存する（1ファイル1コミット）
// ・保存先の版が進んでいたら（conflict）、取り直して統合し、保存し直す（3回まで）
// ・保存できないとき（鍵切れ・オフライン）は控えに残し、次の保存（flush・次の入力）で送る
// 控え：kc.cache.v1 ＝ { [path]: { sha, doc } }（最後に読んだ・保存した版＝統合の base）
//       kc.pending.v1 ＝ { [path]: { doc, labels: string[] } }（まだ保存していない版）
import { mergeDocs } from '../core/merge.js';
import { emptyMaster, emptyYear } from '../core/model.js';

const SYNC_CACHE_KEY = 'kc.cache.v1';
const SYNC_PENDING_KEY = 'kc.pending.v1';
const SYNC_DELAY_MS = 1500;
const SYNC_MAX_RETRY = 3;
const SYNC_YEAR_PATH = /^years\/(\d{4})\.json$/;
const syncClone = v => JSON.parse(JSON.stringify(v));
const syncText = doc => `${JSON.stringify(doc, null, 2)}\n`;
const syncDedupe = list => [...new Set(list)];
const syncIsPath = p => p === 'master.json' || SYNC_YEAR_PATH.test(p);
const syncIsObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
// 失敗の種類。conflict を3回超えた・中身が読めないなどは other
const syncErrKind = e => (e && (e.kind === 'auth' || e.kind === 'network') ? e.kind : 'other');

export function createSync({ store, storage, now = () => new Date().toISOString(), setTimer = setTimeout, clearTimer = clearTimeout, onChange = () => {} }) {
  let cur = store;
  let cache = {};                // path → { sha, doc }（base。画面には渡さない）
  const shown = {};              // path → cache の写し（画面が読む）
  const pend = {};               // path → { doc, labels, sending, seq }
  const inflight = new Map();    // path → 保存中の Promise
  const rerun = new Set();       // 保存中に flush が来た path
  const saveErr = new Map();     // path → 'auth'|'network'|'other'
  let loadErr = null;
  let keepErr = null;            // 控えに書けなかった
  let merged = false;
  let timer = null;
  const db = { master: emptyMaster(), years: {} };

  const blankDoc = path => (path === 'master.json' ? emptyMaster() : emptyYear(Number(path.match(SYNC_YEAR_PATH)[1])));
  const labelsOf = p => syncDedupe([...p.sending, ...p.labels]);

  function rebuild() {
    const view = path => (pend[path] ? pend[path].doc : shown[path] || null);
    db.master = view('master.json') || emptyMaster();
    const years = {};
    for (const path of new Set([...Object.keys(shown), ...Object.keys(pend)])) {
      const m = path.match(SYNC_YEAR_PATH);
      if (m && view(path)) years[Number(m[1])] = view(path);
    }
    db.years = years;
  }

  function setCache(path, sha, doc) {
    cache[path] = { sha, doc };
    shown[path] = syncClone(doc);
  }

  function persist() {
    try {
      storage.setItem(SYNC_CACHE_KEY, JSON.stringify(cache));
      const out = {};
      for (const [path, p] of Object.entries(pend)) out[path] = { doc: p.doc, labels: labelsOf(p) };
      if (Object.keys(out).length) storage.setItem(SYNC_PENDING_KEY, JSON.stringify(out));
      else storage.removeItem(SYNC_PENDING_KEY);
      keepErr = null;
    } catch {
      keepErr = 'other';
    }
  }

  function changed() {
    persist();
    rebuild();
    onChange();
  }

  function loadCached() {
    const read = key => {
      try {
        const v = JSON.parse(storage.getItem(key));
        return syncIsObj(v) ? v : {};
      } catch {
        return {};
      }
    };
    const c = read(SYNC_CACHE_KEY);
    const pp = read(SYNC_PENDING_KEY);
    cache = {};
    for (const k of Object.keys(shown)) delete shown[k];
    for (const k of Object.keys(pend)) delete pend[k];
    for (const [path, v] of Object.entries(c)) {
      if (syncIsPath(path) && syncIsObj(v) && syncIsObj(v.doc)) setCache(path, typeof v.sha === 'string' ? v.sha : null, v.doc);
    }
    for (const [path, v] of Object.entries(pp)) {
      if (!syncIsPath(path) || !syncIsObj(v) || !syncIsObj(v.doc)) continue;
      const labels = Array.isArray(v.labels) ? syncDedupe(v.labels.filter(x => typeof x === 'string')) : [];
      pend[path] = { doc: v.doc, labels, sending: [], seq: 0 };
    }
    rebuild();
    onChange();
    return Object.keys(cache).length + Object.keys(pend).length > 0;
  }

  // 一覧の sha が控えと違うファイルだけを取り直す。未保存分があるファイルは統合し、最後に保存する
  async function refresh() {
    try {
      const [root, years] = await Promise.all([cur.list(''), cur.list('years')]);
      const listed = [];
      for (const f of root) if (f.name === 'master.json') listed.push(['master.json', f.sha]);
      for (const f of years) if (/^\d{4}\.json$/.test(f.name)) listed.push([`years/${f.name}`, f.sha]);
      const targets = listed.filter(([path, sha]) => !inflight.has(path) && !(cache[path] && cache[path].sha === sha));
      const got = await Promise.all(targets.map(([path]) => cur.get(path).then(g => [path, g])));
      let bad = null;
      for (const [path, g] of got) {
        if (!g || inflight.has(path)) continue;
        let remote;
        try {
          remote = JSON.parse(g.text);
        } catch {
          bad = 'other';
          continue;
        }
        const p = pend[path];
        if (p) {
          const m = mergeDocs(cache[path] ? cache[path].doc : null, p.doc, remote, now());
          p.doc = m.doc;
          if (m.textMerged) merged = true;
        }
        setCache(path, g.sha, remote);
      }
      loadErr = bad;
    } catch (e) {
      loadErr = syncErrKind(e);
    }
    changed();
    if (!loadErr && Object.keys(pend).length) await flush();
  }

  function edit(path, collection, record, label) {
    if (!syncIsPath(path)) throw new Error(`保存先のパスが不正: ${path}`);
    let p = pend[path];
    if (!p) {
      p = { doc: syncClone(cache[path] ? cache[path].doc : blankDoc(path)), labels: [], sending: [], seq: 0 };
      pend[path] = p;
    }
    if (!Array.isArray(p.doc[collection])) p.doc[collection] = [];
    const list = p.doc[collection];
    const rec = { ...syncClone(record), updatedAt: now() };
    const i = list.findIndex(x => x && x.id === rec.id);
    if (i >= 0) list[i] = rec;
    else list.push(rec);
    if (label && !p.labels.includes(label)) p.labels.push(label);
    p.seq++;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      return flush();
    }, SYNC_DELAY_MS);
    changed();
    return syncClone(rec);
  }

  // 1ファイルを保存する。保存できたら true
  async function saveFile(path) {
    const p = pend[path];
    if (!p) return true;
    p.sending = labelsOf(p);
    p.labels = [];
    const seq0 = p.seq;
    const message = p.sending.length > 1 ? `${p.sending[0]} ほか${p.sending.length - 1}件` : p.sending[0] || `${path} を更新`;
    let doc = syncClone(p.doc);
    let sha = cache[path] ? cache[path].sha : null;
    try {
      for (let retry = 0; ; retry++) {
        try {
          const res = await cur.put(path, syncText(doc), sha, message);
          setCache(path, res.sha, doc);
          p.sending = [];
          if (p.seq === seq0 && pend[path] === p) delete pend[path];
          saveErr.delete(path);
          changed();
          return true;
        } catch (e) {
          if (!e || e.kind !== 'conflict' || retry >= SYNC_MAX_RETRY) throw e;
        }
        // 他の端末が先に保存していた → 取り直して統合し、保存し直す
        const g = await cur.get(path);
        if (g) {
          const remote = JSON.parse(g.text);
          const m = mergeDocs(cache[path] ? cache[path].doc : null, doc, remote, now());
          if (m.textMerged) merged = true;
          // 保存中に来た入力は、統合した版の上に載せ直す
          p.doc = p.seq === seq0 ? syncClone(m.doc) : mergeDocs(doc, p.doc, m.doc, now()).doc;
          doc = m.doc;
          sha = g.sha;
          setCache(path, g.sha, remote);
        } else {
          sha = null;
        }
        changed();
      }
    } catch (e) {
      saveErr.set(path, syncErrKind(e));
      p.labels = labelsOf(p);
      p.sending = [];
      changed();
      return false;
    }
  }

  // 同じファイルの保存は同時に1つまで。保存中に来た分は、終わってから次の保存に回す
  function saveOne(path) {
    if (inflight.has(path)) {
      rerun.add(path);
      return inflight.get(path);
    }
    const job = (async () => {
      let ok = false;
      try {
        ok = await saveFile(path);
      } finally {
        inflight.delete(path);
      }
      const again = rerun.delete(path);
      if (again && ok && pend[path]) await saveOne(path);
      else onChange();
    })();
    inflight.set(path, job);
    onChange();
    return job;
  }

  function flush() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    return Promise.all(Object.keys(pend).map(saveOne)).then(() => undefined);
  }

  function status() {
    const files = Object.values(pend);
    const pending = files.reduce((n, p) => n + Math.max(1, labelsOf(p).length), 0);
    const state = inflight.size ? 'saving' : files.length ? 'unsaved' : 'saved';
    const lastError = saveErr.size ? [...saveErr.values()][0] : loadErr || keepErr || null;
    return { state, pending, lastError, merged };
  }

  return {
    db,
    loadCached,
    refresh,
    edit,
    flush,
    setStore(s) {
      cur = s;
      onChange();
    },
    status,
    ackMerged() {
      merged = false;
      onChange();
    },
  };
}
