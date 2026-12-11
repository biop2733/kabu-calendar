// ルール・格言（設計書 8.4）。#/notes/rule|proverb（?add=1 で追加、?edit=<id> で編集、?id=<id> でその1件に印）
// ・タブでルールと格言を切り替える。一覧は本文・理由（格言は出典）・きっかけのリンク。並びは作った順
// ・きっかけを押すと、その年・月の詳細を開く。記録が削除印付き・見つからないなら「（削除された記録）」で押せない
//   銘柄のメモへのきっかけ（{year, stockNoteId}）は「名前（コード）のメモ 12/10」、押すと銘柄の詳細。メモか銘柄が削除済みなら同じく押せない
// ・追加は「追加」で確定（本文が空なら足さない）。編集は打つたびに保存。削除は確認を挟む
import { h, uiClone, field, bindValue } from './dom.js';
import { newId, parseYmd } from '../core/util.js';
import { alive, placeYear } from '../core/model.js';
import { monthHash } from './view-month.js';
import { stockLabel } from '../core/stocks.js';
import { stockHash } from './view-stocks.js';

export const NOTES_KIND = {
  rule: { name: 'ルール', reason: 'なぜ守るか' },
  proverb: { name: '格言', reason: '出典・誰の言葉' },
};

const notesSorted = (ctx, kind) => alive(ctx.db.master.notes).filter(n => n.kind === kind).slice()
  .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

// きっかけ（{year, entryId} か {year, stockNoteId}）→ { label, hash }。記録が削除印付き・見つからないなら hash は null
// places：年 → placeYear の結果（同じ描画の中で使い回す）
export function noteLinkInfo(ctx, link, places = new Map()) {
  const gone = { label: '（削除された記録）', hash: null };
  const y = Number(link && link.year);
  const yd = ctx.db.years[y];
  if (link && link.stockNoteId) {
    const n = yd && alive(yd.stockNotes).find(x => x.id === link.stockNoteId);
    const s = n && alive(ctx.db.master.stocks).find(x => x.id === n.stockId);
    if (!s) return gone;
    const d = parseYmd(n.date || '');
    const day = !Number.isFinite(d.d) ? '' : d.y === parseYmd(ctx.today).y ? `${d.m}/${d.d}` : `${d.y}/${d.m}/${d.d}`;
    return { label: `${stockLabel(s)}のメモ ${day}`.trim(), hash: stockHash({ s: s.id }) };
  }
  const e = yd && alive(yd.entries).find(x => x.id === link.entryId);
  if (!e) return gone;
  if (!places.has(y)) places.set(y, placeYear(ctx.db, y, ctx.cal()));
  const key = e.templateId ? `t:${e.templateId}` : `a:${e.id}`;
  const it = places.get(y).find(i => i.key === key);
  if (!it) return gone;
  return { label: `${y}年${it.month}月 ${it.title}`, hash: monthHash(y, it.month, { d: key }) };
}

export function noteLinkEl(info) {
  return info.hash
    ? h('a', { class: 'n-link', 'data-role': 'note-link', href: info.hash }, info.label)
    : h('span', { class: 'n-link gone', 'data-role': 'note-link' }, info.label);
}

export function renderNotes(ctx, el, route) {
  const kind = route.parts[1] === 'proverb' ? 'proverb' : 'rule';
  const K = NOTES_KIND[kind];
  const p = route.params;
  ctx.setTitle('ルール・格言');
  // 編集・印の対象が別の種類なら、その種類のタブへ移す
  const target = p.get('edit') || p.get('id');
  const tn = target ? alive(ctx.db.master.notes).find(n => n.id === target) : null;
  if (tn && tn.kind !== kind && NOTES_KIND[tn.kind]) {
    ctx.go(`#/notes/${tn.kind}?${p.get('edit') ? 'edit' : 'id'}=${encodeURIComponent(target)}`, { replace: true });
    return;
  }
  const back = () => ctx.go(`#/notes/${kind}`, { replace: true });
  const places = new Map();
  const list = h('div', { class: 'n-list', 'data-role': 'notes' });
  const draw = () => {
    while (list.firstChild) list.removeChild(list.firstChild);
    const notes = notesSorted(ctx, kind);
    if (!notes.length && p.get('add') !== '1') list.appendChild(h('div', { class: 'hint' }, `${K.name}はまだ無い`));
    for (const n of notes) {
      list.appendChild(n.id === p.get('edit') ? notesEditor(ctx, n, K, back) : notesCard(ctx, n, K, places, p.get('id'), draw));
    }
  };
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '種類' },
    Object.entries(NOTES_KIND).map(([k, v]) => h('a', { class: 'tab', role: 'tab', 'data-role': 'notes-tab', 'data-kind': k,
      href: `#/notes/${k}`, 'aria-selected': String(k === kind) }, v.name)));
  const add = h('button', { type: 'button', class: 'btn primary', 'data-role': 'note-add',
    onclick: () => ctx.go(`#/notes/${kind}?add=1`, { replace: true }) }, `${K.name}を追加`);
  el.appendChild(h('div', { class: 'stack notes' }, tabs,
    p.get('add') === '1' ? notesAddForm(ctx, kind, K, back) : h('div', { class: 'btns' }, add),
    list));
  draw();
  const focus = list.querySelector('[data-role="note-form"], .n-item.sel');
  if (focus) focus.scrollIntoView({ block: 'nearest' });
}

function notesCard(ctx, n, K, places, markId, redraw) {
  const links = (n.links || []).map(l => noteLinkEl(noteLinkInfo(ctx, l, places)));
  const del = h('button', { type: 'button', class: 'btn small', 'data-role': 'note-delete', onclick: () => {
    if (!window.confirm(`この${K.name}を削除する？`)) return;
    ctx.edit('master.json', 'notes', { ...uiClone(n), deleted: true }, `${K.name}を削除`);
    ctx.sync.flush();
    redraw();
  } }, '削除');
  const text = String(n.text || '');
  return h('article', { class: `card n-item${n.id === markId ? ' sel' : ''}`, 'data-role': 'note', 'data-id': n.id },
    h('div', { class: text.trim() ? 'n-text' : 'n-text empty' }, text.trim() ? text : '（本文が空）'),
    n.reason ? h('div', { class: 'n-row' }, h('span', { class: 'n-cap' }, K.reason), h('span', { class: 'n-reason' }, n.reason)) : null,
    links.length ? h('div', { class: 'n-row' }, h('span', { class: 'n-cap' }, 'きっかけ'), h('span', { class: 'n-links' }, links)) : null,
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn small', 'data-role': 'note-edit',
        onclick: () => ctx.go(`#/notes/${n.kind}?edit=${encodeURIComponent(n.id)}`, { replace: true }) }, '編集'),
      del));
}

// 既にある1件の編集。打つたびに保存し、欄を離れたらすぐ保存を試みる
function notesEditor(ctx, n, K, onClose) {
  const cur = () => ctx.db.master.notes.find(x => x.id === n.id) || n;
  const save = patch => ctx.edit('master.json', 'notes', { ...uiClone(cur()), ...patch }, `${K.name}を更新`);
  const text = bindValue(h('textarea', { class: 'fld', 'data-field': 'text', rows: 3 }), () => cur().text || '');
  const reason = bindValue(h('textarea', { class: 'fld', 'data-field': 'reason', rows: 3 }), () => cur().reason || '');
  text.addEventListener('input', () => save({ text: text.value }));
  reason.addEventListener('input', () => save({ reason: reason.value }));
  for (const x of [text, reason]) x.addEventListener('change', () => ctx.sync.flush());
  const places = new Map();
  const links = (n.links || []).map(l => noteLinkEl(noteLinkInfo(ctx, l, places)));
  return h('article', { class: 'card n-item n-edit', 'data-role': 'note-form', 'data-id': n.id },
    field('本文', text), field(K.reason, reason),
    links.length ? h('div', { class: 'n-row' }, h('span', { class: 'n-cap' }, 'きっかけ'), h('span', { class: 'n-links' }, links)) : null,
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn', 'data-role': 'note-close', onclick: () => {
        ctx.sync.flush();
        onClose();
      } }, '閉じる'),
      h('button', { type: 'button', class: 'btn del', 'data-role': 'note-delete', onclick: () => {
        if (!window.confirm(`この${K.name}を削除する？`)) return;
        ctx.edit('master.json', 'notes', { ...uiClone(cur()), deleted: true }, `${K.name}を削除`);
        ctx.sync.flush();
        onClose();
      } }, '削除')));
}

// 新しい1件。「追加」で確定する（本文が空なら足さない）
function notesAddForm(ctx, kind, K, onClose) {
  const text = h('textarea', { class: 'fld', 'data-field': 'text', rows: 3 });
  const reason = h('textarea', { class: 'fld', 'data-field': 'reason', rows: 3 });
  const hint = h('span', { class: 'hint' });
  text.addEventListener('input', () => {
    text.classList.remove('req');
    hint.className = 'hint';
    hint.textContent = '';
  });
  const save = () => {
    if (!text.value.trim()) {
      text.classList.add('req');
      hint.className = 'hint req';
      hint.textContent = '本文を入れる';
      text.focus();
      return;
    }
    const note = { id: newId('n'), kind, text: text.value, reason: reason.value, links: [], createdAt: new Date().toISOString(), deleted: false };
    ctx.edit('master.json', 'notes', note, `${K.name}を追加`);
    ctx.sync.flush();
    onClose();
  };
  return h('section', { class: 'card n-item n-edit', 'data-role': 'note-form' },
    h('h2', {}, `${K.name}を追加`),
    field('本文', text, hint), field(K.reason, reason),
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn primary', 'data-role': 'note-save', onclick: save }, '追加'),
      h('button', { type: 'button', class: 'btn', 'data-role': 'note-cancel', onclick: onClose }, 'やめる')));
}
