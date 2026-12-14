// 画面の起動と骨組み（ナビ・保存の状態・場所の切り替え）。build.js の FILES で常に最後に置く
// 場所はハッシュ：#/home、#/month/<年>/<月>（詳細は ?d=<itemKey>）、#/stocks（詳細は ?s=<id>）、#/notes/rule|proverb、#/reviews/<年>、#/search、#/settings
// ナビ：PC の左は ホーム・月・銘柄・ルール格言・検索・設定。スマホは下のタブ4つ（ホーム・月・銘柄・ルール）＋ヘッダーの右に検索と設定。
// 振り返り（#/reviews/<年>）は月のページから開く下の画面（古いブックマークのためにアドレスは残す）
// 端末の設定 kc.settings ＝ { mode: 'github'|'local', owner, repo, token }、表示の好み kc.view ＝ 'calendar'|'list'
// 今日は画面が前面に戻ったときと 60 秒ごとに計算し直し、日付が替わっていたら描き直す（入力中は欄を離れてから）
// 確認用（URL に ?today=YYYY-MM-DD があるときだけ）：今日をその日付に固定する。window.__kc（sync を読む・時計を進める）と window.__kcTestStore（保存先の差し替え）
import { h, clear, refreshBound, icon, fmtDayLong } from './dom.js';
import { jstToday, ymd, parseYmd } from '../core/util.js';
import { makeCal } from '../core/market.js';
import { createSync } from '../store/sync.js';
import { createGithubStore, StoreError } from '../store/github.js';
import { createLocalStore } from '../store/local.js';
import { renderSettings } from './view-settings.js';
import { renderMonth, updateMonth } from './view-month.js';
import { renderStocks, updateStocks } from './view-stocks.js';
import { renderNotes } from './view-notes.js';
import { renderHome } from './view-home.js';
import { renderReviews } from './view-reviews.js';
import { renderSearch } from './view-search.js';

const APP_SETTINGS_KEY = 'kc.settings';
const APP_VIEW_KEY = 'kc.view';
const APP_CACHE_KEYS = ['kc.cache.v1', 'kc.pending.v1'];
const APP_PC_MQ = window.matchMedia('(min-width: 768px)');
const APP_QUERY = new URLSearchParams(location.search);
const APP_TEST = APP_QUERY.has('today');

const APP_TODAY_EVERY_MS = 60000;

// 'YYYY-MM-DD' として正しい日付ならその文字、違えば null
function appYmdOrNull(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const { y, m, d } = parseYmd(s);
  return ymd(y, m, d) === s ? s : null;
}
let appFixedToday = appYmdOrNull(APP_QUERY.get('today'));   // 確認用：?today= の日付（window.__kc.setToday で進める）
const appReadToday = () => appFixedToday || jstToday(new Date());
let appToday = appReadToday();

// tab：スマホの下のタブに出す（4つ）。ほかの2つ（検索・設定）はスマホではヘッダーの右。
// 振り返りはナビに置かない（月のページの「年の振り返り」から開く。#/reviews/<年> を開いているあいだは「月」を選択中にする）
const APP_NAV = [
  { key: 'home', pc: 'ホーム', sp: 'ホーム', tab: true },
  { key: 'month', pc: '月', sp: '月', tab: true },
  { key: 'stocks', pc: '銘柄', sp: '銘柄', tab: true },
  { key: 'notes', pc: 'ルール・格言', sp: 'ルール', tab: true },
  { key: 'search', pc: '検索', sp: '検索' },
  { key: 'settings', pc: '設定', sp: '設定' },
];
// 場所の名前 → 選択中にするナビ
const APP_NAV_OF = { reviews: 'month' };
// 画面：{ render(ctx, el, route), update?(ctx, el, route) → 同じ画面の中で済ませたら true }
const APP_VIEWS = {
  home: { render: renderHome },
  month: { render: renderMonth, update: updateMonth },
  stocks: { render: renderStocks, update: updateStocks },
  notes: { render: renderNotes },
  reviews: { render: renderReviews },
  search: { render: renderSearch },
  settings: { render: renderSettings },
};

function appNavHref(key) {
  const { y, m } = parseYmd(appToday);
  return { home: '#/home', month: `#/month/${y}/${m}`, stocks: '#/stocks', notes: '#/notes/rule',
    search: '#/search', settings: '#/settings' }[key];
}

export function parseRoute(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const qi = raw.indexOf('?');
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || '', parts, params: new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '') };
}

// 形の合わない場所は、近い正しい場所に置き換える（null なら正しい）
function appFixRoute(r) {
  const { y, m } = parseYmd(appToday);
  const yearOk = s => /^\d{4}$/.test(s || '');
  switch (r.name) {
    case 'home': case 'search': case 'settings':
      return null;
    case 'month': {
      const mm = Number(r.parts[2]);
      return yearOk(r.parts[1]) && Number.isInteger(mm) && mm >= 1 && mm <= 12 && String(mm) === r.parts[2] ? null : `#/month/${y}/${m}`;
    }
    case 'stocks':
      return r.parts.length === 1 ? null : '#/stocks';
    case 'notes':
      return r.parts[1] === 'rule' || r.parts[1] === 'proverb' ? null : '#/notes/rule';
    case 'reviews':
      return yearOk(r.parts[1]) ? null : `#/reviews/${y}`;
    default:
      return '#/home';
  }
}

// ---- 設定と保存先 ----
function appLoadSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(APP_SETTINGS_KEY));
    if (v && (v.mode === 'local' || v.mode === 'github')) return v;
  } catch {
    // 読めない設定は無いものとして扱う
  }
  return null;
}

const appFailStore = (kind, message) => {
  const fail = async () => {
    throw new StoreError(kind, null, message);
  };
  return { list: fail, get: fail, put: fail };
};

let appTestStore = null;   // 確認用：Store か (設定) => Store

function appStoreFor(s) {
  if (APP_TEST && appTestStore) return typeof appTestStore === 'function' ? appTestStore(s) : appTestStore;
  if (!s) return appFailStore('other', '保存先が未設定');
  if (s.mode === 'local') return createLocalStore(localStorage);
  if (!s.owner || !s.repo || !s.token) return appFailStore('auth', '鍵が無い');
  return createGithubStore({ owner: s.owner, repo: s.repo, token: s.token });
}

// sync は保存先を替えるたびに作り直す。古い方は控えに書けず、画面にも知らせない（世代で止める）
let appSync = null;
let appSyncGen = 0;
function appStartSync(store) {
  const gen = ++appSyncGen;
  const live = () => gen === appSyncGen;
  const storage = {
    getItem: k => localStorage.getItem(k),
    setItem: (k, v) => {
      if (live()) localStorage.setItem(k, v);
    },
    removeItem: k => {
      if (live()) localStorage.removeItem(k);
    },
  };
  appSync = createSync({ store, storage, onChange: () => {
    if (live()) appQueueUi();
  } });
  return appSync;
}

// 保存先の切り替え。同じ保存先（鍵だけ替える）なら未保存を残して保存し直す。
// 別の保存先なら端末の控えを消す。未保存が残っていれば確認し、取り消したら何もしない
async function appApplySettings(next) {
  const cur = appLoadSettings();
  const same = !!cur && cur.mode === next.mode && (next.mode === 'local' || (cur.owner === next.owner && cur.repo === next.repo));
  if (same) {
    localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(next));
    appSync.setStore(appStoreFor(next));
    appQueueUi();
    await appSync.refresh();
    return 'saved';
  }
  const n = appSync.status().pending;
  if (n > 0 && !window.confirm(`未保存 ${n}件を捨てて切り替える？`)) return 'cancel';
  appSync.setStore(appFailStore('other', '切り替え済み'));   // 古い方の未保存は送らない
  localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(next));
  appStartSync(appStoreFor(next));
  for (const k of APP_CACHE_KEYS) localStorage.removeItem(k);
  appSync.loadCached();
  appRenderView();
  appUpdateStatus();
  await appSync.refresh();
  return 'switched';
}

function appClearToken() {
  const cur = appLoadSettings();
  if (!cur) return;
  const next = { ...cur };
  delete next.token;
  localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(next));
  appSync.setStore(appStoreFor(next));
  appUpdateStatus();
}

async function appTestConnection(s) {
  const notFound = { kind: 'err', text: 'リポジトリが見つからない（名前か鍵の対象を確認）' };
  try {
    const files = await appStoreFor(s).list('');
    // GitHub は見つからないリポジトリも空のフォルダと同じく [] で返す（github.js の list は 404 を [] にする）
    if (!files.length) return notFound;
    return { kind: 'ok', text: files.some(f => f.name === 'master.json') ? '接続できた' : '接続できた（master.json はまだ無い）' };
  } catch (e) {
    if (e && e.kind === 'auth') return { kind: 'err', text: '鍵が無効' };
    if (e && e.kind === 'network') return { kind: 'err', text: '通信できない（回線を確認）' };
    return notFound;
  }
}

// ---- 画面の骨組み ----
const appRoot = document.getElementById('app');
let appEls = null;
let appRenderedSig = '';
let appViewStale = false;
let appUiQueued = false;
let appAlertKey = '';
let appCurrent = null;   // { name, view }
let appExternal = false;   // 入力欄を別の端末の変更（読み直し・統合）で差し替えた → 知らせを出す
let appSettled = false;    // 最初の読み込みが終わった
let appTodayTimer = null;

const appCtx = {
  get today() {
    return appToday;
  },
  fresh: true,   // 場所が替わって描いた（true）か、同じ場所をデータの変化で描き直した（false）か

  get db() {
    return appSync.db;
  },
  get sync() {
    return appSync;
  },
  cal: () => makeCal(appSync.db.master.holidayOverrides),
  isPc: () => APP_PC_MQ.matches,
  setTitle(t) {
    appEls.title.textContent = t;
    document.title = `${t} - 月イベント`;
  },
  go(hash, { replace = false } = {}) {
    if (replace) location.replace(hash);
    else location.hash = hash;
  },
  // 自分の入力で変わった分は描き直さない（入力中の欄を壊さない）。画面側が必要な所だけ直す
  edit(path, collection, record, label) {
    const r = appSync.edit(path, collection, record, label);
    appRenderedSig = appDataSig();
    return r;
  },
  viewMode: () => (localStorage.getItem(APP_VIEW_KEY) === 'list' ? 'list' : 'calendar'),
  setViewMode(v) {
    localStorage.setItem(APP_VIEW_KEY, v === 'list' ? 'list' : 'calendar');
  },
  settings: appLoadSettings,
  applySettings: appApplySettings,
  testConnection: appTestConnection,
  clearToken: appClearToken,
};

// 骨組み：PC は左のナビ（ロゴ・線画のアイコン付き）、スマホは上のヘッダー（右に検索の虫めがね・設定）と下の浮いたタブ4つ。
// ヘッダーは見出しの上に今日の日付（描くたびに直す＝日付が替わっても追う）
function appBuildChrome() {
  const pc = APP_PC_MQ.matches;
  const day = h('div', { class: 'top-day', 'data-role': 'top-day' });
  const title = h('h1', { 'data-role': 'title' });
  const head = h('div', { class: 'top-title' }, day, title);
  const state = h('span', { class: 'save-state', 'data-role': 'save-state', 'aria-live': 'polite' });
  const alerts = h('div', { class: 'alerts', 'data-role': 'alerts' });
  const main = h('main', { class: 'view' });
  const nav = key => APP_NAV.find(n => n.key === key);
  const link = (n, label, withIcon) => h('a', { href: appNavHref(n.key), 'data-nav': n.key }, withIcon ? icon(n.key) : null, label);
  clear(appRoot);
  if (pc) {
    appRoot.appendChild(h('div', { class: 'shell pc' },
      h('aside', { class: 'sb' }, h('div', { class: 'sb-brand' }, h('span', { class: 'sb-logo' }, icon('stock')), '月イベント'),
        h('nav', { class: 'sb-nav', 'aria-label': '画面' }, APP_NAV.map(n => link(n, n.pc, true)))),
      h('div', { class: 'body' }, h('header', { class: 'top' }, head, state), alerts, main)));
  } else {
    // 検索は虫めがねだけ（名前は aria-label・title）。ヘッダーの幅を食わない
    const search = h('a', { href: appNavHref('search'), 'data-nav': 'search', class: 'top-search', 'aria-label': '検索', title: '検索' }, icon('search'));
    appRoot.appendChild(h('div', { class: 'shell sp' },
      h('header', { class: 'top' }, head, state, search, link(nav('settings'), nav('settings').sp, false)),
      alerts, main,
      h('nav', { class: 'tabbar', 'aria-label': '画面' }, APP_NAV.filter(n => n.tab).map(n => link(n, n.sp, true)))));
  }
  appEls = { day, title, state, alerts, main };
  appAlertKey = '';
  appCurrent = null;
}

function appDataSig() {
  return JSON.stringify(appSync.db.master) + JSON.stringify(appSync.db.years);
}

// force：同じ画面でも描き直す（データが外から変わったとき）。fresh：場所が替わった（URL の指定を当て直してよい）
function appRenderView(force = true, fresh = true) {
  const route = parseRoute(location.hash);
  appCtx.fresh = fresh;
  appEls.day.textContent = fmtDayLong(appToday);
  const navKey = APP_NAV_OF[route.name] || route.name;
  for (const a of appRoot.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === navKey) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const view = APP_VIEWS[route.name] || APP_VIEWS.home;
  const done = !force && appCurrent && appCurrent.name === route.name && view.update && view.update(appCtx, appEls.main, route);
  if (!done) {
    clear(appEls.main);
    view.render(appCtx, appEls.main, route);
  }
  appCurrent = { name: route.name };
  appRenderedSig = appDataSig();
  appViewStale = false;
  document.documentElement.dataset.route = location.hash;
}

function appOnRoute() {
  const fix = appFixRoute(parseRoute(location.hash));
  if (fix) {
    history.replaceState(null, '', fix);
  }
  appRenderView(!!fix);
}

function appEditing() {
  const a = document.activeElement;
  return !!a && appEls.main.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT'
    || (a.tagName === 'INPUT' && a.type !== 'radio' && a.type !== 'checkbox' && a.type !== 'button'));
}

// データが外から変わった（読み直し・統合）→ 描き直す。入力中なら欄を離れるまで待つ
function appRefreshView() {
  if (appEditing()) {
    appViewStale = true;
    return;
  }
  const x = window.scrollX;
  const y = window.scrollY;
  appRenderView(true, false);
  window.scrollTo(x, y);
}

function appQueueUi() {
  if (appUiQueued) return;
  appUiQueued = true;
  queueMicrotask(() => {
    appUiQueued = false;
    // データを映す欄（dom.js の bindValue）は入力中でも差し替える。最初の読み込みが終わるまでは、入力中でなければ知らせない
    if (refreshBound(appEls.main) && (appSettled || appEditing())) appExternal = true;
    appUpdateStatus();
    if (appDataSig() !== appRenderedSig) appRefreshView();
  });
}

// 今日を計算し直す。日付が替わっていたらナビの行き先を直して描き直す（入力中は欄を離れてから）
function appCheckToday() {
  const t = appReadToday();
  if (t === appToday) return;
  appToday = t;
  for (const a of appRoot.querySelectorAll('[data-nav]')) a.setAttribute('href', appNavHref(a.dataset.nav));
  appRefreshView();
}

function appArmToday(ms) {
  if (appTodayTimer !== null) clearInterval(appTodayTimer);
  appTodayTimer = setInterval(appCheckToday, ms);
}

function appRetry() {
  if (appSync.status().pending) appSync.flush();
  else appSync.refresh();
}

const APP_ERR_TEXT = { auth: '鍵が無効。設定で入れ直す', network: '通信できない。回線が戻れば保存する' };

function appUpdateStatus() {
  const st = appSync.status();
  const s = appEls.state;
  s.textContent = st.state === 'saving' ? '保存中' : st.state === 'unsaved' ? `未保存 ${st.pending}件` : '保存済み';
  s.dataset.state = st.state;
  const noStore = !appLoadSettings();
  const key = JSON.stringify([noStore, st.lastError, st.pending > 0, st.merged, appExternal]);
  if (key === appAlertKey) return;   // 同じ中身なら作り直さない（押しかけのボタンを消さない）
  appAlertKey = key;
  const box = clear(appEls.alerts);
  if (noStore) {
    box.appendChild(h('div', { class: 'st warn', 'data-role': 'no-store' }, h('span', {}, '保存先が未設定'),
      h('a', { href: '#/settings' }, '設定を開く')));
  }
  if (st.lastError) {
    const k = st.lastError;
    const text = APP_ERR_TEXT[k] || (st.pending ? '保存できない' : '読み込めない');
    box.appendChild(h('div', { class: k === 'network' ? 'st warn' : 'st err', 'data-role': 'save-error' },
      h('span', {}, text),
      k === 'auth' ? h('a', { href: '#/settings', 'data-role': 'auth-link' }, '設定を開く') : null,
      h('button', { type: 'button', class: 'btn small', 'data-role': 'retry', onclick: appRetry }, '再試行')));
  }
  if (st.merged) {
    box.appendChild(h('div', { class: 'st info', 'data-role': 'merged' }, h('span', {}, '別の端末の内容と統合した'),
      h('button', { type: 'button', class: 'btn small', onclick: () => appSync.ackMerged() }, '閉じる')));
  }
  if (appExternal) {
    box.appendChild(h('div', { class: 'st info', 'data-role': 'external-update' }, h('span', {}, '別の端末の変更を反映した'),
      h('button', { type: 'button', class: 'btn small', onclick: () => {
        appExternal = false;
        appUpdateStatus();
      } }, '閉じる')));
  }
}

function appInstallTestHooks() {
  if (!APP_TEST) return;
  Object.defineProperty(window, '__kcTestStore', {
    configurable: true,
    get: () => appTestStore,
    set: v => {
      appTestStore = v || null;
      appSync.setStore(appStoreFor(appLoadSettings()));
    },
  });
  window.__kc = {
    get sync() {
      return appSync;
    },
    get today() {
      return appToday;
    },
    // 時計を進める：次に今日を計算し直したとき（前面に戻った・見回り）この日付になる
    setToday(v) {
      const t = appYmdOrNull(v);
      if (!t) throw new Error(`日付が不正: ${v}`);
      appFixedToday = t;
    },
    // 見回りの間隔を替える（確認を速くするため）
    todayEvery(ms) {
      appArmToday(ms);
    },
  };
}

function appStart() {
  appBuildChrome();
  const settings = appLoadSettings();
  appStartSync(appStoreFor(settings));
  appSync.loadCached();
  if (!settings) history.replaceState(null, '', '#/settings');
  else {
    const fix = appFixRoute(parseRoute(location.hash));
    if (fix) history.replaceState(null, '', fix);
  }
  appRenderView();
  appUpdateStatus();
  appInstallTestHooks();

  window.addEventListener('hashchange', appOnRoute);
  window.addEventListener('online', () => appSync.flush());
  window.addEventListener('pagehide', () => appSync.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') appSync.flush();
    else if (document.visibilityState === 'visible') {
      appCheckToday();
      if (appLoadSettings()) appSync.refresh();
    }
  });
  appArmToday(APP_TODAY_EVERY_MS);
  document.addEventListener('focusout', () => {
    if (!appViewStale) return;
    setTimeout(() => {
      if (appViewStale && !appEditing()) appRefreshView();
    }, 250);
  });
  APP_PC_MQ.addEventListener('change', () => {
    appBuildChrome();
    appRenderView();
    appUpdateStatus();
  });

  const ready = () => {
    appSettled = true;
    document.documentElement.dataset.ready = '1';
  };
  if (settings) appSync.refresh().then(ready, ready);
  else ready();
}

appStart();
