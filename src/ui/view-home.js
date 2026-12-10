// ホーム（設計書 8.2）。#/home
// ・見出しは「YYYY年M月 第n週」。12月は「来年の日程が未入力 n件」を出し、実日付の入力一覧（設定）へ案内する
// ・今日の1件：ルール・格言（本文が空の物は除く）から日付で決まる1件。「次へ」で送る（開いているあいだだけ）
// ・今週・来週：重要度の高い順。★★★は強調し、★★以下は「▸ ★★以下 n件」に畳む。行を押すとその月の詳細を開く
// ・去年の今ごろ：過去の同じ月・週で、メモのある記録を新しい年から（最大5年分）
// ・「メモを書く」は今週の月ページを、その週の一覧で開く（#/month/<年>/<月>?w=<週>。表示の好みは変えない）
import { h, clear, fmtMd, stars } from './dom.js';
import { parseYmd } from '../core/util.js';
import { alive, currentWeek, nextWeek, weekItems, pastSameWeek, unscheduledCount } from '../core/model.js';
import { pickDaily } from '../core/daily.js';
import { monthHash } from './view-month.js';
import { NOTES_KIND, noteLinkInfo, noteLinkEl } from './view-notes.js';

let homeDailyDay = '';
let homeDailyOffset = 0;   // 「次へ」で送った数。日が替われば 0 に戻す

export function renderHome(ctx, el) {
  const cw = currentWeek(ctx.today);
  const cal = ctx.cal();
  ctx.setTitle(`${cw.year}年${cw.month}月 第${cw.week}週`);
  const parts = [];
  if (cw.month === 12) {
    const n = unscheduledCount(ctx.db, cw.year + 1);
    if (n > 0) {
      parts.push(h('a', { class: 'st warn h-notice', 'data-role': 'unscheduled', href: `#/settings?sec=schedule&year=${cw.year + 1}` },
        h('span', {}, `来年の日程が未入力 ${n}件`), h('span', { class: 'h-go' }, '実日付の入力一覧へ')));
    }
  }
  parts.push(homeDaily(ctx));
  parts.push(h('section', { class: 'card h-weeks' },
    homeWeek(ctx, '今週', cw, cal, 'this-week'), homeWeek(ctx, '来週', nextWeek(cw), cal, 'next-week')));
  parts.push(homeLastYear(ctx, cw, cal));
  parts.push(h('div', { class: 'btns' },
    h('a', { class: 'btn primary', 'data-role': 'write-memo', href: monthHash(cw.year, cw.month, { w: cw.week }) }, 'メモを書く')));
  el.appendChild(h('div', { class: 'stack home' }, parts));
}

function homeDaily(ctx) {
  if (homeDailyDay !== ctx.today) {
    homeDailyDay = ctx.today;
    homeDailyOffset = 0;
  }
  const list = alive(ctx.db.master.notes).filter(n => String(n.text || '').trim() !== '');
  const box = h('section', { class: 'card h-daily', 'data-role': 'daily' });
  const draw = () => {
    clear(box);
    const n = pickDaily(list, ctx.today, homeDailyOffset);
    if (!n) {
      delete box.dataset.id;
      box.append(h('h2', {}, '今日の1件'), h('div', { class: 'hint' }, 'ルール・格言はまだ無い'),
        h('a', { href: '#/notes/rule' }, 'ルール・格言を書く'));
      return;
    }
    box.dataset.id = n.id;
    const K = NOTES_KIND[n.kind] || NOTES_KIND.rule;
    const places = new Map();
    const links = (n.links || []).map(l => noteLinkEl(noteLinkInfo(ctx, l, places)));
    // append は null を「null」の文字にするので、無い物は除いてから渡す
    box.append(...[
      h('div', { class: 'h-daily-head' }, h('h2', {}, `今日の1件（${K.name}）`),
        h('button', { type: 'button', class: 'btn small', 'data-role': 'daily-next', disabled: list.length < 2, onclick: () => {
          homeDailyOffset++;
          draw();
        } }, '次へ')),
      h('div', { class: 'h-daily-text' }, n.text),
      n.reason ? h('div', { class: 'h-daily-sub' }, `${K.reason}：`, n.reason) : null,
      links.length ? h('div', { class: 'h-daily-sub' }, 'きっかけ：', links) : null].filter(Boolean));
  };
  draw();
  return box;
}

// 日付の見せ方（月ページと同じ）：入力・規則の日付、目安（点線）、時期、未定
function homeDateLabel(i) {
  if (i.dateKind === 'period') return h('span', { class: 'dt' }, i.dateText || `${i.month}/${i.period.from}〜${i.month}/${i.period.to}`);
  if (!i.dates.length) return h('span', { class: 'dt none' }, i.dateText || '未定');
  return h('span', { class: i.dateKind === 'guess' ? 'dt guess' : 'dt', title: i.dateKind === 'guess' ? '目安の日付' : null }, i.dates.map(fmtMd).join('・'));
}

function homeRow(i) {
  return h('a', { class: `h-row imp${i.importance}`, 'data-role': 'home-item', 'data-key': i.key, href: monthHash(i.year, i.month, { d: i.key }) },
    h('span', { class: 'h-imp' }, stars(i.importance)),
    homeDateLabel(i),
    h('span', { class: 'h-title' }, i.title),
    i.memo.trim() ? h('span', { class: 'h-memo' }, 'メモあり') : null);
}

function homeWeek(ctx, label, wk, cal, role) {
  const imp = i => Number(i.importance) || 0;
  const items = weekItems(ctx.db, wk, cal).slice().sort((a, b) => imp(b) - imp(a));   // 同じ重要度は月ページの並び
  const top = items.filter(i => imp(i) >= 3);
  const rest = items.filter(i => imp(i) < 3);
  const cap = `${wk.year === parseYmd(ctx.today).y ? '' : `${wk.year}年`}${wk.month}月第${wk.week}週`;
  let body;
  if (!items.length) body = h('div', { class: 'hint' }, 'イベントなし');
  else {
    const restBox = h('div', { class: 'h-rows', hidden: true }, rest.map(homeRow));
    const foldText = open => `${open ? '▾' : '▸'} ★★以下 ${rest.length}件`;
    const fold = rest.length ? h('button', { type: 'button', class: 'h-fold', 'data-role': 'fold', 'aria-expanded': 'false', onclick: () => {
      const open = restBox.hidden;
      restBox.hidden = !open;
      fold.textContent = foldText(open);
      fold.setAttribute('aria-expanded', String(open));
    } }, foldText(false)) : null;
    body = [top.length ? h('div', { class: 'h-rows' }, top.map(homeRow)) : null, fold, restBox];
  }
  return h('div', { class: 'h-week', 'data-role': role }, h('h2', {}, label, h('span', { class: 'h-cap' }, cap)), body);
}

function homeLastYear(ctx, cw, cal) {
  const past = pastSameWeek(ctx.db, cw, cal);
  return h('section', { class: 'card h-last', 'data-role': 'last-year' },
    h('h2', {}, '去年の今ごろ', h('span', { class: 'h-cap' }, `${cw.month}月第${cw.week}週`)),
    past.length ? past.map(g => h('div', { class: 'h-past', 'data-year': g.year },
      h('div', { class: 'h-past-year' }, `${g.year}年`),
      g.items.map(i => h('a', { class: 'h-past-item', 'data-key': i.key, href: monthHash(g.year, i.month, { d: i.key }) },
        h('span', { class: 'h-past-title' }, i.title), h('span', { class: 'h-past-memo' }, i.memo)))))
      : h('div', { class: 'hint' }, 'メモのある記録はまだ無い'));
}
