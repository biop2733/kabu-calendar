// 設定（設計書 8.7）。#/settings（?sec=<区画か小見出し>&year=<年> でそこへ送り、実日付の入力一覧の年を選ぶ）
// 区画は4つ（上のボタン。data-group）：connection（保存先）／events（イベント管理）／export（書き出し）／help（ヘルプ・版）
// 小見出し（data-section）：イベント管理の中に templates（定例）・categories（カテゴリ）・schedule（実日付の入力一覧）・holidays（祝日の手直し）、
//   ヘルプ・版の中に help（ヘルプ）・about（版）。保存先と書き出しは区画そのものが data-section（connection・export）を持つ
// ?sec= は小見出しの名前を先に探し、無ければ区画の名前（古いブックマークの templates・schedule・about なども、そのままその小見出しへ）
// ctx.settings() → 今の設定、ctx.applySettings(next) → 'saved'|'switched'|'cancel'、ctx.testConnection(s) → { kind, text }、ctx.clearToken()
import { h, clear, field, fmtMd, stars, uiClone } from './dom.js';
import { newId, parseYmd } from '../core/util.js';
import { jpHolidays } from '../core/holidays.js';
import { evalDateRule, validateDateRule } from '../core/daterule.js';
import { alive, upsertTemplateEntry } from '../core/model.js';
import { exportJson, csvEvents, csvNotes, csvReviews, csvStocks, csvStockNotes } from '../core/export.js';
import { detailImpButtons, detailCatSelect, detailWeekSelect } from './view-detail.js';

// 開いているあいだだけ覚える選択（描き直しても残す）
const setUi = { schedYear: 0, schedAll: false, tplMonth: 0, tplEdit: null, holYear: 0 };
const SET_SECTIONS = [['connection', '保存先'], ['events', 'イベント管理'], ['export', '書き出し'], ['help', 'ヘルプ・版']];

export function renderSettings(ctx, el, route) {
  ctx.setTitle('設定');
  const p = route ? route.params : new URLSearchParams();
  const fresh = ctx.fresh !== false;   // データの変化での描き直しでは URL の指定を当て直さない
  const now = parseYmd(ctx.today);
  if (fresh && /^\d{4}$/.test(p.get('year') || '')) setUi.schedYear = Number(p.get('year'));
  if (!setUi.schedYear) setUi.schedYear = now.y;
  if (!setUi.tplMonth) setUi.tplMonth = now.m;
  if (!setUi.holYear) setUi.holYear = now.y;
  // 区画どうしの描き直し（カテゴリの改名 → 定例の一覧、祝日 → 実日付の目安）
  const hub = {};
  const subs = [setConnection(ctx), setTemplates(ctx, hub), setCategories(ctx, hub), setSchedule(ctx, hub), setHolidays(ctx, hub),
    setExport(ctx), setHelp(), setAbout()];
  const sub = name => subs.find(x => x.dataset.section === name);
  const group = (key, title, ...children) => h('section', { class: 'card set-group', 'data-group': key }, h('h2', {}, title), children);
  const groups = [
    sub('connection'),
    group('events', 'イベント管理', sub('templates'), sub('categories'), sub('schedule'), sub('holidays')),
    sub('export'),
    group('help', 'ヘルプ・版', sub('help'), sub('about')),
  ];
  groups[0].dataset.group = 'connection';
  groups[2].dataset.group = 'export';
  const toGroup = name => groups.find(x => x.dataset.group === name);
  const show = t => {
    if (t) t.scrollIntoView({ block: 'start' });
  };
  const nav = h('div', { class: 'set-nav', 'data-role': 'sec-nav' },
    SET_SECTIONS.map(([k, label]) => h('button', { type: 'button', class: 'btn small', 'data-to': k, onclick: () => show(toGroup(k)) }, label)));
  el.appendChild(h('div', { class: 'stack settings' }, nav, groups));
  if (fresh && p.get('sec')) show(sub(p.get('sec')) || toGroup(p.get('sec')));
}

const setInYear = (y, v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= `${y}-01-01` && v <= `${y}-12-31`);
const setTplSort = (a, b) => a.month - b.month || a.week - b.week || (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// 実日付の入力一覧（設計書 6.5・8.7）：公表日程の定例を月順に並べ、年を選んで日付を続けて入れる。
// 「規則で決まる定例も出す」で、規則で計算した日付の上書きも同じ一覧から入れる
function setSchedule(ctx, hub) {
  const sec = h('section', { class: 'set-sub', 'data-section': 'schedule' });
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
    sec.append(h('h3', {}, '実日付の入力一覧'),
      h('div', { class: 'set-bar' }, yearSel, h('label', { class: 'check' }, all, '規則で決まる定例も出す（計算した日付の上書き）'), missing),
      list.length ? h('div', { class: 'sch-list' }, list.map(t => setSchedRow(ctx, t, y, cal, count))) : h('div', { class: 'hint' }, '公表日程の定例は無い'));
    count();
  };
  hub.schedule = draw;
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

// ---- 定例イベントの管理（設計書 8.7・31）：月ごとの一覧。追加・編集・廃止（削除は置かない）・週の中の並べ替え ----
const SET_KIND = [['rule', '規則で決まる'], ['scheduled', '公表日程（年ごとに入れる）'], ['period', '時期だけ']];
const SET_RTYPE = [['nthWeekday', '第n曜日'], ['days', '日にち'], ['lastBD', '月末の営業日から数える'], ['firstBD', '月初の営業日から数える']];
const SET_SHIFT = [['none', 'ずらさない'], ['prev', '休業日なら前の営業日'], ['next', '休業日なら次の営業日']];
const SET_NTH = [['1', '第1'], ['2', '第2'], ['3', '第3'], ['4', '第4'], ['5', '第5'], ['-1', '最終']];
const SET_WD = ['日', '月', '火', '水', '木', '金', '土'];

function setTemplates(ctx, hub) {
  const sec = h('section', { class: 'set-sub', 'data-section': 'templates' });
  const draw = () => {
    clear(sec);
    const m = setUi.tplMonth;
    const all = alive(ctx.db.master.templates);
    if (setUi.tplEdit && setUi.tplEdit !== 'new' && !all.some(t => t.id === setUi.tplEdit)) setUi.tplEdit = null;
    const months = h('div', { class: 'm-months', 'data-role': 'tpl-month', role: 'group', 'aria-label': '月' },
      Array.from({ length: 12 }, (_, i) => h('button', { type: 'button', class: 'mbtn', 'data-month': i + 1, 'aria-pressed': String(i + 1 === m),
        onclick: () => {
          setUi.tplMonth = i + 1;
          setUi.tplEdit = null;
          draw();
        } }, `${i + 1}月`)));
    const add = h('button', { type: 'button', class: 'btn primary', 'data-role': 'tpl-add', onclick: () => {
      setUi.tplEdit = 'new';
      draw();
    } }, '定例を追加');
    const cats = new Map(alive(ctx.db.master.categories).map(c => [c.id, c.name]));
    const list = all.filter(t => t.month === m).sort(setTplSort);
    const close = () => {
      setUi.tplEdit = null;
      draw();
    };
    const form = setUi.tplEdit ? setTplForm(ctx, setUi.tplEdit === 'new' ? null : all.find(t => t.id === setUi.tplEdit), m, close) : null;
    const weeks = [1, 2, 3, 4].map(w => {
      const g = list.filter(t => t.week === w);
      return h('div', { class: 'tp-week' }, h('h3', {}, `第${w}週`),
        g.length ? g.map((t, i) => setTplRow(ctx, t, i, g.length, cats, draw)) : h('div', { class: 'hint' }, 'なし'));
    });
    sec.append(...[h('h3', {}, '定例イベント'), h('div', { class: 'set-bar' }, months, add), form, h('div', { class: 'tp-list' }, weeks)].filter(Boolean));
  };
  hub.templates = draw;
  draw();
  return sec;
}

function setTplRow(ctx, t, i, n, cats, redraw) {
  const btn = (role, label, fn, off) => h('button', { type: 'button', class: 'btn small', 'data-role': role, disabled: !!off, onclick: fn }, label);
  const sub = [stars(t.importance), t.dateText, cats.get(t.categoryId) || ''].filter(Boolean).join('　');
  return h('div', { class: `tp-row imp${t.importance}${t.active ? '' : ' off'}`, 'data-role': 'tpl', 'data-id': t.id },
    h('div', { class: 'tp-main' },
      h('span', { class: 'tp-title' }, t.title, t.active ? null : h('span', { class: 'm-tag' }, '廃止')),
      h('span', { class: 'tp-sub' }, sub)),
    h('div', { class: 'btns' },
      btn('tpl-edit', '編集', () => {
        setUi.tplEdit = t.id;
        redraw();
      }),
      btn('tpl-up', '上へ', () => setTplMove(ctx, t, -1, redraw), i === 0),
      btn('tpl-down', '下へ', () => setTplMove(ctx, t, 1, redraw), i === n - 1),
      btn('tpl-retire', t.active ? '廃止' : '廃止を取り消す', () => {
        ctx.edit('master.json', 'templates', { ...uiClone(t), active: !t.active }, `定例「${t.title}」を${t.active ? '廃止' : '再開'}`);
        redraw();
      })));
}

// 同じ月・週の中で1つ上（-1）／下（+1）と入れ替える。order は 1 から振り直す
function setTplMove(ctx, t, dir, redraw) {
  const group = alive(ctx.db.master.templates).filter(x => x.month === t.month && x.week === t.week).sort(setTplSort);
  const i = group.findIndex(x => x.id === t.id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= group.length) return;
  [group[i], group[j]] = [group[j], group[i]];
  group.forEach((x, k) => {
    if ((x.order ?? 0) !== k + 1) ctx.edit('master.json', 'templates', { ...uiClone(x), order: k + 1 }, `${t.month}月の定例の並びを変更`);
  });
  redraw();
}

// 日付の決め方の下書き（欄の値。文字のまま持ち、保存のときに形を作る）
function setDraftOf(t) {
  const dr = t && t.dateRule && typeof t.dateRule === 'object' ? t.dateRule : { kind: 'rule', rule: { type: 'nthWeekday', n: 1, weekday: 5 }, shift: 'none' };
  const R = dr.kind === 'rule' ? dr.rule : dr.kind === 'scheduled' ? dr.guess : null;
  const of = (type, k, v0) => (R && R.type === type && R[k] != null ? String(R[k]) : v0);
  return {
    kind: SET_KIND.some(([k]) => k === dr.kind) ? dr.kind : 'rule',
    rtype: R && SET_RTYPE.some(([k]) => k === R.type) ? R.type : dr.kind === 'scheduled' ? '' : 'nthWeekday',
    n: of('nthWeekday', 'n', '1'), weekday: of('nthWeekday', 'weekday', '5'),
    days: R && R.type === 'days' && Array.isArray(R.days) ? R.days.join(',') : '',
    back: of('lastBD', 'back', '0'), forward: of('firstBD', 'forward', '0'),
    shift: SET_SHIFT.some(([k]) => k === dr.shift) ? dr.shift : 'none',
    from: dr.kind === 'period' ? String(dr.from) : '1', to: dr.kind === 'period' ? String(dr.to) : '10',
  };
}

const setInt = v => {
  const s = String(v ?? '').normalize('NFKC').trim();
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
};

function setRuleOf(d) {
  if (d.kind === 'period') return { kind: 'period', from: setInt(d.from), to: setInt(d.to) };
  let R = null;
  if (d.rtype === 'nthWeekday') R = { type: 'nthWeekday', n: setInt(d.n), weekday: setInt(d.weekday) };
  else if (d.rtype === 'days') R = { type: 'days', days: String(d.days).normalize('NFKC').split(/[^0-9]+/).filter(Boolean).map(Number) };
  else if (d.rtype === 'lastBD') R = { type: 'lastBD', back: setInt(d.back) };
  else if (d.rtype === 'firstBD') R = { type: 'firstBD', forward: setInt(d.forward) };
  return d.kind === 'scheduled' ? { kind: 'scheduled', guess: R, shift: d.shift } : { kind: 'rule', rule: R, shift: d.shift };
}

// 定例の追加・編集。dateRule は validateDateRule に通らなければ保存しない
function setTplForm(ctx, t, month0, onClose) {
  const d = setDraftOf(t);
  const ty = parseYmd(ctx.today).y;
  const monthSel = h('select', { class: 'fld', 'data-field': 'month', value: String(t ? t.month : month0) },
    Array.from({ length: 12 }, (_, i) => h('option', { value: i + 1 }, `${i + 1}月`)));
  const weekSel = detailWeekSelect(t ? t.week : 1);
  const title = h('input', { class: 'fld', type: 'text', 'data-field': 'title', value: t ? t.title : '' });
  const titleHint = h('span', { class: 'hint' });
  const dateText = h('input', { class: 'fld', type: 'text', 'data-field': 'dateText', value: t ? t.dateText || '' : '' });
  const catList = alive(ctx.db.master.categories);
  const other = catList.find(c => c.name === 'その他') || catList[0];
  const cat = detailCatSelect(ctx, t ? t.categoryId : other ? other.id : '');
  let importance = t ? Number(t.importance) || 1 : 2;
  const imp = detailImpButtons(importance, n => {
    importance = n;
  });
  const impact = h('textarea', { class: 'fld', 'data-field': 'impact', rows: 3, value: t ? t.impact || '' : '' });
  const prev = h('div', { class: 'fld auto', 'data-role': 'tpl-preview', 'aria-live': 'polite' });
  const err = h('div', { 'data-role': 'tpl-error', 'aria-live': 'polite' });
  const ruleBox = h('div', { class: 'tp-rule', 'data-role': 'tpl-rule' });

  const preview = () => {
    const dr = setRuleOf(d);
    const m = Number(monthSel.value);
    if (validateDateRule(dr)) {
      prev.textContent = '日付の決め方が未完成';
      return;
    }
    const r = evalDateRule(dr, ty, m, ctx.cal());
    let s;
    if (r.kind === 'period') s = `${m}/${r.period.from}〜${m}/${r.period.to}`;
    else if (r.dates.length) s = r.dates.map(x => (x.startsWith(`${ty}-`) ? fmtMd(x) : x)).join('・') + (r.kind === 'guess' ? '（目安）' : '');
    else s = dr.kind === 'scheduled' ? '目安なし（年ごとに入れる）' : 'その月には無い';
    prev.textContent = `${ty}年${m}月：${s}`;
  };
  const sel = (name, opts, after) => {
    const s = h('select', { class: 'fld', 'data-field': name, value: d[name] }, opts.map(([v, l]) => h('option', { value: v }, l)));
    s.addEventListener('change', () => {
      d[name] = s.value;
      (after || preview)();
    });
    return s;
  };
  const inp = (name, attrs) => {
    const i = h('input', { class: 'fld', 'data-field': name, value: d[name], ...attrs });
    i.addEventListener('input', () => {
      d[name] = i.value;
      preview();
    });
    return i;
  };
  const num = name => inp(name, { type: 'number', inputmode: 'numeric', min: name === 'back' || name === 'forward' ? 0 : 1, max: 31, step: 1 });
  const drawRule = () => {
    clear(ruleBox);
    const parts = [field('日付の決め方', sel('kind', SET_KIND, () => {
      if (d.kind === 'rule' && !d.rtype) d.rtype = 'nthWeekday';
      drawRule();
    }))];
    if (d.kind === 'period') parts.push(field('始まりの日', num('from')), field('終わりの日（月末で切る）', num('to')));
    else {
      parts.push(field(d.kind === 'scheduled' ? '目安の規則' : '規則', sel('rtype', d.kind === 'scheduled' ? [['', '目安なし'], ...SET_RTYPE] : SET_RTYPE, drawRule)));
      if (d.rtype === 'nthWeekday') parts.push(field('第n', sel('n', SET_NTH)), field('曜日', sel('weekday', SET_WD.map((w, i) => [String(i), `${w}曜`]))));
      else if (d.rtype === 'days') parts.push(field('日（カンマ区切り）', inp('days', { type: 'text', inputmode: 'numeric' })));
      else if (d.rtype === 'lastBD') parts.push(field('月末の営業日から何営業日前', num('back')));
      else if (d.rtype === 'firstBD') parts.push(field('月初の営業日から何営業日後', num('forward')));
      if (d.rtype === 'nthWeekday' || d.rtype === 'days') parts.push(field('休業日のとき', sel('shift', SET_SHIFT)));
    }
    ruleBox.appendChild(h('div', { class: 'form-grid' }, parts));
    preview();
  };
  monthSel.addEventListener('change', preview);
  title.addEventListener('input', () => {
    title.classList.remove('req');
    titleHint.className = 'hint';
    titleHint.textContent = '';
  });
  drawRule();

  const showErr = text => {
    err.className = text ? 'st err' : '';
    err.textContent = text;
  };
  const save = () => {
    const name = title.value.trim();
    const dr = setRuleOf(d);
    let why = validateDateRule(dr);
    if (why && d.kind === 'period' && Number.isInteger(dr.from) && Number.isInteger(dr.to) && dr.from > dr.to) why = '始まりの日が終わりの日より後';
    if (!name) {
      title.classList.add('req');
      titleHint.className = 'hint req';
      titleHint.textContent = '内容を入れる';
    }
    if (why) showErr(`日付の決め方が正しくない：${why}`);
    else if (!name) showErr('内容を入れる');
    if (why || !name) return;
    showErr('');
    const cur = t ? ctx.db.master.templates.find(x => x.id === t.id) || t : null;
    const month = Number(monthSel.value);
    const week = Number(weekSel.value);
    const base = cur ? uiClone(cur) : { id: newId('t'), active: true, deleted: false };
    let order = base.order;
    if (!cur || cur.month !== month || cur.week !== week) {
      const same = alive(ctx.db.master.templates).filter(x => x.month === month && x.week === week && x.id !== base.id);
      order = Math.max(0, ...same.map(x => Number(x.order) || 0)) + 1;
    }
    const rec = { ...base, month, week, order, dateText: dateText.value.trim(), dateRule: dr, categoryId: cat.value, title: name,
      impact: impact.value, importance };
    ctx.edit('master.json', 'templates', rec, `定例「${name}」を${cur ? '更新' : '追加'}`);
    ctx.sync.flush();
    setUi.tplMonth = month;
    onClose();
  };

  return h('div', { class: 'tp-form', 'data-role': 'tpl-form' },
    h('h3', {}, t ? `定例を編集：${t.title}` : '定例を追加'),
    h('div', { class: 'form-grid' }, field('月', monthSel), field('週', weekSel), field('カテゴリ', cat)),
    field('内容', title, titleHint),
    field('日付の書き方（表示用）', dateText),
    ruleBox,
    field(`${ty}年の日付`, prev),
    h('div', { class: 'fl' }, h('span', { class: 'fl-cap' }, '重要度'), imp),
    field('相場への影響・注目ポイント', impact),
    err,
    h('div', { class: 'btns' },
      h('button', { type: 'button', class: 'btn primary', 'data-role': 'tpl-save', onclick: save }, '保存'),
      h('button', { type: 'button', class: 'btn', 'data-role': 'tpl-cancel', onclick: onClose }, 'やめる')));
}

// ---- カテゴリ：改名（打つたびに保存）と追加。記録は id で持つので、改名しても years/ は書き換わらない ----
function setCategories(ctx, hub) {
  const sec = h('section', { class: 'set-sub', 'data-section': 'categories' });
  const draw = () => {
    clear(sec);
    const cats = alive(ctx.db.master.categories).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const used = id => alive(ctx.db.master.templates).filter(t => t.categoryId === id).length;
    const rows = cats.map(c => {
      const name = h('input', { class: 'fld', type: 'text', 'data-field': 'name', value: c.name, 'aria-label': 'カテゴリ名' });
      name.addEventListener('input', () => {
        const v = name.value.trim();
        name.classList.toggle('req', !v);
        if (!v) return;
        const cur = ctx.db.master.categories.find(x => x.id === c.id) || c;
        ctx.edit('master.json', 'categories', { ...uiClone(cur), name: v }, 'カテゴリを改名');
      });
      name.addEventListener('change', () => {
        ctx.sync.flush();
        if (hub.templates && !setUi.tplEdit) hub.templates();   // 定例のフォームを開いているときは下書きを消さない
      });
      return h('div', { class: 'cat-row', 'data-role': 'cat', 'data-id': c.id }, name, h('span', { class: 'hint' }, `定例 ${used(c.id)}件`));
    });
    const add = h('input', { class: 'fld', type: 'text', 'data-field': 'new-cat', 'aria-label': '新しいカテゴリ名' });
    add.addEventListener('input', () => add.classList.remove('req'));
    const addBtn = h('button', { type: 'button', class: 'btn', 'data-role': 'cat-add', onclick: () => {
      const v = add.value.trim();
      if (!v) {
        add.classList.add('req');
        return;
      }
      const order = Math.max(0, ...alive(ctx.db.master.categories).map(x => Number(x.order) || 0)) + 1;
      ctx.edit('master.json', 'categories', { id: newId('c'), name: v, order, deleted: false }, 'カテゴリを追加');
      ctx.sync.flush();
      draw();
      if (hub.templates) hub.templates();
    } }, '追加');
    sec.append(h('h3', {}, 'カテゴリ'), h('div', { class: 'cat-list' }, rows),
      h('div', { class: 'cat-add' }, field('新しいカテゴリ', add), addBtn));
  };
  draw();
  return sec;
}

// ---- 祝日の手直し（設計書 6.6・8.7）：法改正・臨時の祝日の追加と、祝日を外す指定。削除は確認を挟む ----
const SET_HOL_ACTION = [['add', '休業日として足す'], ['remove', '祝日から外す']];

function setHolidays(ctx, hub) {
  const sec = h('section', { class: 'set-sub', 'data-section': 'holidays' });
  const draw = () => {
    clear(sec);
    const ty = parseYmd(ctx.today).y;
    const y = setUi.holYear;
    const overrides = ctx.db.master.holidayOverrides || [];
    const years = [...new Set([ty - 1, ty, ty + 1, y])].sort((a, b) => a - b);
    const yearSel = h('select', { class: 'fld', 'data-role': 'hol-year', 'aria-label': '年', value: String(y), onchange: e => {
      setUi.holYear = Number(e.target.value);
      draw();
    } }, years.map(v => h('option', { value: v }, `${v}年`)));
    const hols = [...jpHolidays(y, overrides)];
    const mine = alive(overrides).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const date = h('input', { class: 'fld', type: 'date', 'data-field': 'hol-date', 'aria-label': '日付' });
    const name = h('input', { class: 'fld', type: 'text', 'data-field': 'hol-name', 'aria-label': '名前' });
    const action = h('select', { class: 'fld', 'data-field': 'hol-action', 'aria-label': '手直しの種類', value: 'add' },
      SET_HOL_ACTION.map(([v, l]) => h('option', { value: v }, l)));
    const hint = h('span', { class: 'hint' });
    date.addEventListener('input', () => date.classList.remove('req'));
    const changed = () => {
      draw();
      if (hub.schedule) hub.schedule();
    };
    const addBtn = h('button', { type: 'button', class: 'btn', 'data-role': 'hol-add', onclick: () => {
      const v = date.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        date.classList.add('req');
        hint.className = 'hint req';
        hint.textContent = '日付を入れる';
        return;
      }
      const same = alive(overrides).find(o => o.date === v);   // 同じ日の手直しは1件にまとめる
      const rec = { id: same ? same.id : newId('h'), date: v, name: name.value.trim() || (action.value === 'add' ? '休日' : ''),
        action: action.value, deleted: false };
      ctx.edit('master.json', 'holidayOverrides', rec, `祝日の手直し（${v}）`);
      ctx.sync.flush();
      setUi.holYear = Number(v.slice(0, 4));
      changed();
    } }, '追加');
    const rows = mine.map(o => h('div', { class: 'hol-row', 'data-role': 'hol-override', 'data-id': o.id },
      h('span', { class: 'hol-d' }, o.date.replaceAll('-', '/')),
      h('span', { class: 'hol-n' }, `${(SET_HOL_ACTION.find(([k]) => k === o.action) || ['', o.action])[1]}${o.name ? `　${o.name}` : ''}`),
      h('button', { type: 'button', class: 'btn small', 'data-role': 'hol-del', onclick: () => {
        if (!window.confirm(`${o.date} の手直しを削除する？`)) return;
        ctx.edit('master.json', 'holidayOverrides', { ...uiClone(o), deleted: true }, `祝日の手直しを削除（${o.date}）`);
        ctx.sync.flush();
        changed();
      } }, '削除')));
    sec.append(h('h3', {}, '祝日の手直し'),
      h('div', { class: 'hol-add' }, field('日付', date), field('名前', name), field('種類', action), addBtn), hint,
      mine.length ? h('div', { class: 'hol-mine' }, rows) : h('div', { class: 'hint' }, '手直しは無い'),
      h('div', { class: 'set-bar' }, yearSel, h('span', { class: 'hint' }, `祝日 ${hols.length}日`)),
      h('div', { class: 'hol-list', 'data-role': 'hol-list' }, hols.map(([dd, nn]) => h('span', { class: 'hol-item' }, `${fmtMd(dd)} ${nn}`))));
  };
  draw();
  return sec;
}

// ---- 書き出し（設計書 8.7）：JSON は全データ（控え用）、CSV は Excel で見る用の5つ。ファイル名は kabu-<種類>-<YYYYMMDD> ----
function setExport(ctx) {
  const stamp = ctx.today.replaceAll('-', '');
  const items = [
    ['all', 'JSON（全データ・控え用）', 'json', 'application/json', () => exportJson(ctx.db)],
    ['events', 'CSV イベント', 'csv', 'text/csv', () => csvEvents(ctx.db, ctx.cal())],
    ['notes', 'CSV ルール・格言', 'csv', 'text/csv', () => csvNotes(ctx.db)],
    ['reviews', 'CSV 振り返り', 'csv', 'text/csv', () => csvReviews(ctx.db)],
    ['stocks', 'CSV 銘柄', 'csv', 'text/csv', () => csvStocks(ctx.db)],
    ['stocknotes', 'CSV 銘柄のメモ', 'csv', 'text/csv', () => csvStockNotes(ctx.db)],
  ];
  return h('section', { class: 'card', 'data-section': 'export' },
    h('h2', {}, '書き出し'),
    h('div', { class: 'btns' }, items.map(([kind, label, ext, type, make]) => h('button', { type: 'button', class: 'btn', 'data-role': 'export', 'data-kind': kind,
      onclick: () => setDownload(`kabu-${kind}-${stamp}.${ext}`, make(), type) }, label))),
    h('div', { class: 'hint' }, 'JSON は削除したものも含む。CSV は BOM 付き UTF-8 で、削除したものは除く'));
}

function setDownload(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- ヘルプと版（ビルドの日時。更新が反映されたかを確かめる）。区画「ヘルプ・版」の小見出し ----
function setAbout() {
  return h('section', { class: 'set-sub', 'data-section': 'about' }, h('h3', {}, 'アプリの版'),
    h('div', { class: 'ver', 'data-role': 'version' }, `版 ${APP_VERSION}`));
}

const SET_HELP = [
  ['画面', ['ホーム：お知らせ（価格帯に入った銘柄・来年の日程が未入力。該当があるときだけ。押すと一覧を開く）、今日の1件、今週・来週のイベント、去年の今ごろ',
    '月：カレンダーと週ごとの一覧。行を押すと詳細を開き、実日付とメモを書く。末尾に今月の振り返り',
    '振り返り：月のページの上の「年の振り返り」で、年の総括と12か月分を並べて開く（12月は末尾の「年の総括を書く」からも）',
    '銘柄：狙っている銘柄の価格帯・株価・メモ。行を押すと詳細を開く。優先度・損切り・利確・取得単価・狙う理由・タグは詳細の「詳しく」で開く',
    'ルール・格言：追加・編集・削除。きっかけを押すと元の記録を開く',
    '検索：スマホは上の虫めがね、PC は左の「検索」。すべての年の定例・メモ・振り返り・ルール・銘柄を文字で探す',
    '設定：保存先／イベント管理（定例・カテゴリ・実日付・祝日）／書き出し／ヘルプ・版']],
  ['銘柄', ['狙う価格帯（下限・上限）と今の株価は手で書く（自動では取らない）。株価を書き換えると書いた日が今日になる',
    '距離：価格帯の中はピンクの「価格帯の中」、上なら「あと n%」（その分下がれば価格帯）、下なら「下限より n% 下」',
    '保有中は取得単価からの損益（詳細では「詳しく」の中）。損切りの目安に達したらピンク、利確の目安に達したらターコイズ',
    '株価を書いてから7日より古いと、日付の代わりに「n日前」を薄い文字で出す',
    '次の決算発表日と権利付最終日（権利確定月の月末の2営業日前）がホームと月のカレンダーに出る（見送りは出さない）',
    'メモに株価を書くと、銘柄の今の株価と日付も書き換える（メモの日付が、銘柄の株価を書いた日と同じか新しいとき）']],
  ['保存', ['入力が止まって1.5秒後、または欄を離れたときに保存', '保存できないときは上に「未保存 n件」。回線が戻るか、鍵を入れ直して再試行',
    '別の端末と同時に書いた分は統合し、「別の端末の内容と統合した」を出す']],
  ['新しい年の準備', ['規則で決まるイベントの日付は自動で出る', '公表日程（FOMC・日銀会合など）は毎年12月に設定の「イベント管理」の「実日付の入力一覧」で来年分を入れる',
    '12月のホームに「来年の日程が未入力 n件」が出る（押すと来年の実日付の入力一覧）']],
  ['定例の管理', ['定例は削除せず廃止にする。廃止した定例は記録のある年にだけ出る', '月・週を変えると、その定例への記録も一緒に動く']],
  ['入力欄の色', ['白：自分で書く欄', '淡いターコイズ：定例から来た値', '灰：自動で計算した値']],
  ['書き出し', ['JSON：全データの控え', 'CSV：Excel で見る用（イベント・ルール格言・振り返り・銘柄・銘柄のメモ）']],
];

function setHelp() {
  return h('section', { class: 'set-sub', 'data-section': 'help' }, h('h3', {}, 'ヘルプ'),
    h('div', { class: 'help', 'data-role': 'help' }, SET_HELP.map(([head, lines]) =>
      h('div', { class: 'help-g' }, h('div', { class: 'help-h' }, `■ ${head}`), lines.map(l => h('div', { class: 'help-i' }, `・${l}`))))));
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
