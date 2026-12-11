// 詳細（設計書 8.3・8.8）。PC は一覧の右のパネル、スマホは全画面（view-month.js が置き場を決める）
// ・定例：定例の情報（定例から来た値＝淡いターコイズ）＋その年の実日付・メモ（自分で書く欄＝白）＋過去の年のメモ＋「この経験をルールにする」
// ・臨時：各欄をその場で直す（手入力）。削除は確認を挟む
// ・臨時の追加：renderAdhocForm。週とカテゴリは select、重要度は ★1〜3 の3つのボタン
// 入力は打つたびに ctx.edit（すぐ控えに書き、1.5 秒止まったら保存）。欄を離れたら（change）すぐ保存を試みる
import { h, fmtMd, stars, uiClone, field, bindValue } from './dom.js';
import { newId, parseYmd, weekOfDay } from '../core/util.js';
import { evalDateRule } from '../core/daterule.js';
import { alive, pastMemos, upsertTemplateEntry } from '../core/model.js';

const detailCats = ctx => alive(ctx.db.master.categories).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const detailInYear = (y, v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= `${y}-01-01` && v <= `${y}-12-31`);

function detailRefField(label, text, key) {
  return h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, label), h('div', { class: 'fld ref', 'data-ref': key }, text));
}

// 日付の入力欄（その年の中だけ）。外れたらエラーの色にして onOk を呼ばない
function detailDateInput(y, value, onOk) {
  const input = h('input', { class: 'fld', type: 'date', 'data-field': 'date', min: `${y}-01-01`, max: `${y}-12-31`, value: value || '' });
  const hint = h('span', { class: 'hint' });
  input.addEventListener('change', () => {
    const ok = detailInYear(y, input.value);
    input.classList.toggle('err', !ok);
    hint.className = ok ? 'hint' : 'hint err';
    hint.textContent = ok ? '' : `${y}年の日付だけ入る`;
    if (ok) onOk(input.value);
  });
  return { input, hint };
}

export function detailImpButtons(value, onPick) {
  const box = h('div', { class: 'imp-btns', 'data-field': 'importance', role: 'group', 'aria-label': '重要度' });
  for (const n of [1, 2, 3]) {
    box.appendChild(h('button', { type: 'button', 'data-value': n, 'aria-pressed': String(n === value), onclick: () => {
      for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === String(n)));
      onPick(n);
    } }, stars(n)));
  }
  return box;
}

export function detailCatSelect(ctx, value) {
  const list = detailCats(ctx);
  const sel = h('select', { class: 'fld', 'data-field': 'categoryId', value: value || '' },
    list.some(c => c.id === value) ? null : h('option', { value: value || '' }, value ? '（削除したカテゴリ）' : '（なし）'),
    list.map(c => h('option', { value: c.id }, c.name)));
  return sel;
}

export function detailWeekSelect(value) {
  return h('select', { class: 'fld', 'data-field': 'week', value: String(value || 1) },
    [1, 2, 3, 4].map(w => h('option', { value: w }, `第${w}週`)));
}

// 定例の日付の決め方を文字にする（その年の計算）
function detailRuleText(ctx, t, y) {
  const r = evalDateRule(t.dateRule, y, t.month, ctx.cal());
  const days = r.dates.map(d => (d.startsWith(`${y}-`) ? fmtMd(d) : d)).join('・');
  const note = t.dateText ? `（${t.dateText}）` : '';
  if (r.kind === 'fixed') return `${days}${note}`;
  if (r.kind === 'guess') return `${days} 目安${note}`;
  if (r.kind === 'period') return `${t.month}/${r.period.from}〜${t.month}/${r.period.to}${note}`;
  return t.dateText || '日付は公表待ち';
}

function detailHead(ctx, title, onClose) {
  return h('div', { class: 'd-head' },
    h('button', { type: 'button', class: 'btn small', 'data-role': 'back', onclick: onClose }, ctx.isPc() ? '閉じる' : '戻る'),
    h('h2', {}, title));
}

// 「この経験をルールにする」：記録が無ければ作り、本文が空のルールにきっかけとしてつなげ、ルールの編集を開く
function detailToRule(ctx, y, month, title, entryId, makeEntry) {
  const all = (ctx.db.years[y] && ctx.db.years[y].entries) || [];
  const found = all.find(e => e.id === entryId);
  if (makeEntry && (!found || found.deleted)) ctx.edit(`years/${y}.json`, 'entries', makeEntry(found), `${y}年${month}月 ${title} の記録を作成`);
  const note = { id: newId('n'), kind: 'rule', text: '', reason: '', links: [{ year: y, entryId }], createdAt: new Date().toISOString(), deleted: false };
  ctx.edit('master.json', 'notes', note, 'ルールを追加');
  ctx.go(`#/notes/rule?edit=${encodeURIComponent(note.id)}`);
}

// onChanged(kind)：'memo'（印だけ直す）／'place'（一覧を描き直す）
export function renderDetail(ctx, item, { onClose, onChanged }) {
  return item.template ? detailTemplate(ctx, item, onClose, onChanged) : detailAdhoc(ctx, item, onClose, onChanged);
}

function detailTemplate(ctx, item, onClose, onChanged) {
  const t = item.template;
  const y = item.year;
  const path = `years/${y}.json`;
  const entryId = `e-${t.id}`;
  const current = () => ((ctx.db.years[y] && ctx.db.years[y].entries) || []).find(e => e.id === entryId) || null;
  const label = what => `${y}年${t.month}月 ${t.title} の${what}を更新`;
  const saveEntry = (patch, what) => {
    const found = current();
    const e = upsertTemplateEntry({ entries: found ? [uiClone(found)] : [] }, t, patch);
    ctx.edit(path, 'entries', e, label(what));
  };
  const entry = current();
  const live = entry && !entry.deleted ? entry : null;
  const cat = detailCats(ctx).find(c => c.id === t.categoryId);

  const date = detailDateInput(y, live ? live.date : '', v => {
    if (!v && !live && !current()) return;   // 記録が無いまま空を入れても何も作らない
    saveEntry({ date: v }, '実日付');
    onChanged('place');
  });
  date.input.addEventListener('blur', () => ctx.sync.flush());
  const memo = bindValue(h('textarea', { class: 'fld', 'data-field': 'memo', rows: 6 }), () => {
    const e = current();
    return e && !e.deleted ? e.memo || '' : '';
  });
  memo.addEventListener('input', () => {
    saveEntry({ memo: memo.value }, 'メモ');
    onChanged('memo', memo.value.trim() !== '');
  });
  memo.addEventListener('change', () => ctx.sync.flush());

  const past = pastMemos(ctx.db, t.id, y);
  const pastBox = h('div', { class: 'd-pastlist', 'data-role': 'past' },
    past.length ? past.map(p => h('div', { class: 'd-past', 'data-year': p.year },
      h('div', { class: 'd-past-head' }, `${p.year}年`, p.date ? `　${p.date.startsWith(`${p.year}-`) ? fmtMd(p.date) : p.date}` : ''),
      h('div', { class: 'd-past-memo' }, p.memo)))
      : h('div', { class: 'hint' }, 'なし'));

  return h('div', { class: 'd-panel', 'data-role': 'detail', 'data-key': item.key },
    detailHead(ctx, `${t.title} ${stars(t.importance)}`, onClose),
    h('section', { class: 'd-sec' },
      h('h3', {}, '定例の情報'),
      h('div', { class: 'd-grid' },
        detailRefField('目安日', detailRuleText(ctx, t, y), 'date'),
        detailRefField('カテゴリ', cat ? cat.name : '', 'category'),
        detailRefField('重要度', stars(t.importance), 'importance')),
      detailRefField('相場への影響・注目ポイント', t.impact || '', 'impact')),
    h('section', { class: 'd-sec' },
      h('h3', {}, `${y}年の記録`),
      field(`実日付（${y}年）`, date.input, date.hint),
      field('メモ', memo)),
    h('section', { class: 'd-sec' }, h('h3', {}, '過去の年のメモ'), pastBox),
    h('div', { class: 'btns' }, h('button', { type: 'button', class: 'btn', 'data-role': 'to-rule',
      onclick: () => detailToRule(ctx, y, t.month, t.title, entryId,
        found => upsertTemplateEntry({ entries: found ? [uiClone(found)] : [] }, t, {})) }, 'この経験をルールにする')));
}

function detailAdhoc(ctx, item, onClose, onChanged) {
  const y = item.year;
  const path = `years/${y}.json`;
  const id = item.entry.id;
  const m0 = item.entry.month;
  const current = () => ((ctx.db.years[y] && ctx.db.years[y].entries) || []).find(e => e.id === id) || item.entry;
  const save = (patch, kind = 'place') => {
    const rec = { ...uiClone(current()), ...patch };
    ctx.edit(path, 'entries', rec, `${y}年${m0}月 臨時イベントを更新`);
    onChanged(kind, (rec.memo || '').trim() !== '');
    return rec;
  };
  const e = current();
  const text = (name, tag = 'input') => {
    const el = bindValue(h(tag, { class: 'fld', 'data-field': name, ...(tag === 'textarea' ? { rows: name === 'memo' ? 6 : 3 } : { type: 'text' }) }),
      () => current()[name] || '');
    el.addEventListener('input', () => save({ [name]: el.value }, name === 'memo' ? 'memo' : 'place'));
    el.addEventListener('change', () => ctx.sync.flush());
    return el;
  };
  const title = text('title');
  const week = detailWeekSelect(e.week);
  week.disabled = !!e.date;
  week.addEventListener('change', () => save({ week: Number(week.value) }));
  const date = detailDateInput(y, e.date, v => {
    const patch = { date: v };
    if (v) {
      const p = parseYmd(v);
      patch.month = p.m;
      patch.week = weekOfDay(p.d);
      week.value = String(patch.week);
    }
    week.disabled = !!v;
    save(patch);
  });
  date.input.addEventListener('blur', () => ctx.sync.flush());
  const cat = detailCatSelect(ctx, e.categoryId);
  cat.addEventListener('change', () => save({ categoryId: cat.value }));
  const imp = detailImpButtons(Number(e.importance) || 1, n => save({ importance: n }));
  const del = h('button', { type: 'button', class: 'btn del', 'data-role': 'delete', onclick: () => {
    if (!window.confirm('この臨時イベントを削除する？')) return;
    ctx.edit(path, 'entries', { ...uiClone(current()), deleted: true }, `${y}年${m0}月 臨時イベントを削除`);
    ctx.sync.flush();
    onChanged('place');
    onClose();
  } }, '削除');

  return h('div', { class: 'd-panel', 'data-role': 'detail', 'data-key': item.key },
    detailHead(ctx, `${e.title || '臨時イベント'} ${stars(e.importance)}`, onClose),
    h('section', { class: 'd-sec' },
      h('h3', {}, `臨時イベント（${y}年）`),
      field('内容', title),
      h('div', { class: 'd-grid' }, field('日付', date.input, date.hint), field('週（日付が無いとき）', week),
        field('時期の書き方', text('dateText')), field('カテゴリ', cat)),
      h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '重要度'), imp),
      field('相場への影響・注目ポイント', text('impact', 'textarea')),
      field('メモ', text('memo', 'textarea'))),
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn', 'data-role': 'to-rule', onclick: () => detailToRule(ctx, y, m0, e.title, id, null) }, 'この経験をルールにする'),
      del));
}

// 臨時の追加。onDone() は足したあと、onCancel() はやめたとき
export function renderAdhocForm(ctx, { year, month, week: weekIn, date: date0, onDone, onCancel }) {
  const y = year;
  const title = h('input', { class: 'fld', type: 'text', 'data-field': 'title' });
  const titleHint = h('span', { class: 'hint' });
  const week = detailWeekSelect(week0Of(weekIn));
  const date = detailDateInput(y, detailInYear(y, date0 || '') ? date0 : '', v => {
    if (v) week.value = String(weekOfDay(parseYmd(v).d));
    week.disabled = !!v;
  });
  week.disabled = !!date.input.value;
  if (date.input.value) week.value = String(weekOfDay(parseYmd(date.input.value).d));
  const dateText = h('input', { class: 'fld', type: 'text', 'data-field': 'dateText' });
  const cats = detailCats(ctx);
  const other = cats.find(c => c.name === 'その他') || cats[0];
  const cat = detailCatSelect(ctx, other ? other.id : '');
  let importance = 2;
  const imp = detailImpButtons(importance, n => {
    importance = n;
  });
  const impact = h('textarea', { class: 'fld', 'data-field': 'impact', rows: 3 });
  const memo = h('textarea', { class: 'fld', 'data-field': 'memo', rows: 4 });
  title.addEventListener('input', () => {
    title.classList.remove('req');
    titleHint.className = 'hint';
    titleHint.textContent = '';
  });

  const add = () => {
    const name = title.value.trim();
    if (!name) {
      title.classList.add('req');
      titleHint.className = 'hint req';
      titleHint.textContent = '内容を入れる';
      title.focus();
      return;
    }
    if (!detailInYear(y, date.input.value)) return;
    const d = date.input.value;
    const p = d ? parseYmd(d) : null;
    const rec = { id: newId('a'), templateId: null, date: d, title: name, month: p ? p.m : month, week: p ? weekOfDay(p.d) : Number(week.value),
      dateText: dateText.value.trim(), categoryId: cat.value, impact: impact.value, importance, memo: memo.value, deleted: false };
    ctx.edit(`years/${y}.json`, 'entries', rec, `${y}年${month}月 臨時イベントを追加`);
    ctx.sync.flush();
    onDone(rec);
  };

  return h('div', { class: 'd-panel', 'data-role': 'adhoc-form' },
    detailHead(ctx, `臨時イベントを追加（${y}年${month}月）`, onCancel),
    h('section', { class: 'd-sec' },
      field('内容', title, titleHint),
      h('div', { class: 'd-grid' }, field('日付', date.input, date.hint), field('週（日付が無いとき）', week),
        field('時期の書き方', dateText), field('カテゴリ', cat)),
      h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '重要度'), imp),
      field('相場への影響・注目ポイント', impact),
      field('メモ', memo)),
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn primary', 'data-role': 'adhoc-save', onclick: add }, '追加'),
      h('button', { type: 'button', class: 'btn', onclick: onCancel }, 'やめる')));
}

function week0Of(w) {
  const n = Number(w);
  return n >= 1 && n <= 4 ? n : 1;
}
