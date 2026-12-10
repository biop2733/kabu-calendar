// 設定（設計書 8.7）。この版は接続の欄だけ
// ctx.settings() → 今の設定、ctx.applySettings(next) → 'saved'|'switched'|'cancel'、ctx.testConnection(s) → { kind, text }、ctx.clearToken()
import { h, field } from './dom.js';

export function renderSettings(ctx, el) {
  ctx.setTitle('設定');
  el.appendChild(h('div', { class: 'stack settings' }, setConnection(ctx)));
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
