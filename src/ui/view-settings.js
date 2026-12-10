// 設定（設計書 8.7）。#/settings（?sec=<区画>&year=<年> でその区画へ送り、実日付の入力一覧の年を選ぶ）
// ctx.settings() → 今の設定、ctx.applySettings(next) → 'saved'|'switched'|'cancel'、ctx.testConnection(s) → { kind, text }、ctx.clearToken()
import { h, clear, field, fmtMd, uiClone } from './dom.js';
import { parseYmd } from '../core/util.js';
import { evalDateRule } from '../core/daterule.js';
import { alive, upsertTemplateEntry } from '../core/model.js';

// 開いているあいだだけ覚える選択（描き直しても残す）
const setUi = { schedYear: 0, schedAll: false };
let setAppliedHash = '';   // URL の指定（?sec・?year）は場所が替わったときだけ当てる（データの描き直しでは当て直さない）

export function renderSettings(ctx, el, route) {
  ctx.setTitle('設定');
  const p = route ? route.params : new URLSearchParams();
  const fresh = location.hash !== setAppliedHash;
  setAppliedHash = location.hash;
  const ty = parseYmd(ctx.today).y;
  if (fresh && /^\d{4}$/.test(p.get('year') || '')) setUi.schedYear = Number(p.get('year'));
  if (!setUi.schedYear) setUi.schedYear = ty;
  el.appendChild(h('div', { class: 'stack settings' }, setConnection(ctx), setSchedule(ctx)));
  const want = p.get('sec');
  if (fresh && want) {
    const sec = [...el.querySelectorAll('[data-section]')].find(s => s.dataset.section === want);
    if (sec) sec.scrollIntoView({ block: 'start' });
  }
}

const setInYear = (y, v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= `${y}-01-01` && v <= `${y}-12-31`);
const setTplSort = (a, b) => a.month - b.month || a.week - b.week || (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// 実日付の入力一覧（設計書 6.5・8.7）：公表日程の定例を月順に並べ、年を選んで日付を続けて入れる。
// 「規則で決まる定例も出す」で、規則で計算した日付の上書きも同じ一覧から入れる
function setSchedule(ctx) {
  const sec = h('section', { class: 'card', 'data-section': 'schedule' });
  const ty = parseYmd(ctx.today).y;
  const draw = () => {
    clear(sec);
    const y = setUi.schedYear;
    const years = [...new Set([ty, ty + 1, y])].sort((a, b) => a - b);
    const yearSel = h('select', { class: 'fld', 'data-role': 'sched-year', 'aria-label': '年', value: String(y), onchange: e => {
      setUi.schedYear = Number(e.target.value);
      draw();
    } }, years.map(v => h('option', { value: v }, `${v}年`)));
    const all = h('input', { type: 'checkbox', 'data-role': 'sched-all', checked: setUi.schedAll, onchange: e => {
      setUi.schedAll = e.target.checked;
      draw();
    } });
    const list = alive(ctx.db.master.templates).filter(t => t.active && t.dateRule
      && (t.dateRule.kind === 'scheduled' || (setUi.schedAll && t.dateRule.kind === 'rule'))).sort(setTplSort);
    const missing = h('span', { class: 'hint', 'data-role': 'sched-missing' });
    const count = () => {
      const yd = ctx.db.years[y];
      const dated = new Set(alive(yd && yd.entries).filter(e => e.templateId && e.date).map(e => e.templateId));
      missing.textContent = `公表日程の未入力 ${list.filter(t => t.dateRule.kind === 'scheduled' && !dated.has(t.id)).length}件`;
    };
    const cal = ctx.cal();
    sec.append(h('h2', {}, '実日付の入力一覧'),
      h('div', { class: 'set-bar' }, yearSel, h('label', { class: 'check' }, all, '規則で決まる定例も出す（計算した日付の上書き）'), missing),
      list.length ? h('div', { class: 'sch-list' }, list.map(t => setSchedRow(ctx, t, y, cal, count))) : h('div', { class: 'hint' }, '公表日程の定例は無い'));
    count();
  };
  draw();
  return sec;
}

function setSchedRow(ctx, t, y, cal, onChanged) {
  const entryId = `e-${t.id}`;
  const current = () => ((ctx.db.years[y] && ctx.db.years[y].entries) || []).find(e => e.id === entryId) || null;
  const e0 = current();
  const r = evalDateRule(t.dateRule, y, t.month, cal);
  const days = r.dates.map(d => (d.startsWith(`${y}-`) ? fmtMd(d) : d)).join('・');
  const calc = r.kind === 'fixed' ? `計算 ${days}` : r.kind === 'guess' ? `目安 ${days}` : '目安なし';
  const input = h('input', { class: 'fld', type: 'date', 'data-field': 'date', min: `${y}-01-01`, max: `${y}-12-31`,
    'aria-label': `${t.title} の実日付`, value: e0 && !e0.deleted ? e0.date || '' : '' });
  const hint = h('span', { class: 'hint' });
  input.addEventListener('change', () => {
    const v = input.value;
    const ok = setInYear(y, v);
    input.classList.toggle('err', !ok);
    hint.className = ok ? 'hint' : 'hint err';
    hint.textContent = ok ? '' : `${y}年の日付だけ入る`;
    if (!ok) return;
    const found = current();
    if (!v && (!found || found.deleted)) return;   // 記録が無いまま空を入れても何も作らない
    const e = upsertTemplateEntry({ entries: found ? [uiClone(found)] : [] }, t, { date: v });
    ctx.edit(`years/${y}.json`, 'entries', e, `${y}年${t.month}月 ${t.title} の実日付を更新`);
    onChanged();
  });
  input.addEventListener('blur', () => ctx.sync.flush());
  return h('div', { class: 'sch-row', 'data-role': 'sched', 'data-id': t.id },
    h('span', { class: 'sch-m' }, `${t.month}月`),
    h('span', { class: 'sch-t' }, t.title, t.dateText ? h('span', { class: 'hint' }, `　${t.dateText}`) : null),
    h('span', { class: r.kind === 'guess' ? 'sch-c dt guess' : 'sch-c' }, calc),
    h('span', { class: 'sch-in' }, input, hint));
}

function setConnection(ctx) {
  const cur = ctx.settings();
  const mk = (name, type, value) => h('input', { class: 'fld', type, 'data-field': name, value: value || '',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const owner = mk('owner', 'text', cur && cur.owner);
  const repo = mk('repo', 'text', cur && cur.repo);
  const token = mk('token', 'password', cur && cur.token);
  const radio = (value, label) => h('label', { class: 'radio' },
    h('input', { type: 'radio', name: 'kc-mode', 'data-field': 'mode', value, checked: (cur ? cur.mode : 'github') === value }), label);
  const modes = [radio('github', 'GitHub'), radio('local', 'この端末だけ（ローカル保存モード）')];
  const result = h('div', { 'data-role': 'conn-result', 'aria-live': 'polite' });
  const testBtn = h('button', { type: 'button', class: 'btn', 'data-role': 'conn-test' }, '接続テスト');
  const saveBtn = h('button', { type: 'button', class: 'btn primary', 'data-role': 'conn-save' }, 'この設定で使う');
  const clearBtn = h('button', { type: 'button', class: 'btn', 'data-role': 'token-clear' }, 'この端末から鍵を消す');

  const mode = () => (modes[1].querySelector('input').checked ? 'local' : 'github');
  const show = (kind, text) => {
    result.className = text ? `st ${kind}` : '';
    result.textContent = text;
  };
  const syncMode = () => {
    const local = mode() === 'local';
    for (const x of [owner, repo, token, testBtn, clearBtn]) x.disabled = local;
    for (const x of [owner, repo, token]) x.classList.remove('req');
  };
  // GitHub のときは3つとも要る。欠けた欄に印を付けて false
  const read = () => {
    if (mode() === 'local') return { mode: 'local' };
    const s = { mode: 'github', owner: owner.value.trim(), repo: repo.value.trim(), token: token.value.trim() };
    let ok = true;
    for (const [x, v] of [[owner, s.owner], [repo, s.repo], [token, s.token]]) {
      x.classList.toggle('req', !v);
      if (!v) ok = false;
    }
    if (!ok) show('warn', 'ユーザー名・リポジトリ名・鍵を入れる');
    return ok ? s : null;
  };

  for (const m of modes) m.querySelector('input').addEventListener('change', () => {
    syncMode();
    show('', '');
  });
  for (const x of [owner, repo, token]) x.addEventListener('input', () => x.classList.toggle('req', false));
  testBtn.addEventListener('click', async () => {
    const s = read();
    if (!s) return;
    show('info', '確かめている');
    const r = await ctx.testConnection(s);
    show(r.kind, r.text);
  });
  saveBtn.addEventListener('click', async () => {
    const s = read();
    if (!s) return;
    const r = await ctx.applySettings(s);
    if (r === 'cancel') return;
    show('ok', r === 'switched' ? '保存先を切り替えた' : '設定を保存した');
  });
  clearBtn.addEventListener('click', () => {
    if (!confirm('この端末から鍵を消す？')) return;
    ctx.clearToken();
    token.value = '';
    show('ok', '鍵を消した');
  });
  syncMode();

  return h('section', { class: 'card', 'data-section': 'connection' },
    h('h2', {}, '保存先'),
    h('div', { class: 'radios', role: 'radiogroup', 'aria-label': '保存先' }, modes),
    h('div', { class: 'form-grid' },
      field('ユーザー名', owner), field('データのリポジトリ名', repo), field('鍵（トークン）', token)),
    h('div', { class: 'btns' }, testBtn, saveBtn, clearBtn),
    result);
}
