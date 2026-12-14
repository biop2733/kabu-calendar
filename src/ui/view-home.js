// ホーム（設計書 8.2、見た目はデザイン刷新 §10）。#/home
// ・今週は今日を含む日曜〜土曜、来週はその次の7日（月・年をまたいでよい。2026-12-14 ユーザー指示）
// ・見出しは「YYYY年 M/D〜M/D」（今週の範囲。年は始まりの日の年）
// ・数字のタイル：今週のイベント件数・今週と来週の★★★の件数（押すと今月の月ページ。どちらも銘柄の予定を含む＝下の一覧の行の数。
//   ★★★は今週・来週の両方に出る物（時期だけ・日付の無い物）を1件と数える）、
//   価格帯に入った銘柄の件数（押すと銘柄の一覧。絞り込みを初めの形に戻す）。
//   12月は来年の公表日程が未入力なら「来年の日程が未入力 n件」のタイル（淡いピンク）を足し、実日付の入力一覧（設定）へ案内する
// ・今日の1件：ルール・格言（本文が空の物は除く）から日付で決まる1件。「次へ」で送る（開いているあいだだけ）
// ・今週・来週：その範囲にかかる項目（日付がその範囲にある・時期がかかる・日付の無い物は置いた週の区切り 1〜7／8〜14／15〜21／22〜月末がかかる）。
//   見出しの右に「M/D(曜)〜M/D(曜)」（今日と違う年なら頭に「YYYY年 」）。
//   重要度の高い順。左に日付のタイル。★★★は強調し、★★以下は「▸ ★★以下 n件」に畳む。行を押すとその月の詳細を開く
//   銘柄の予定（決算・権利付最終日）も日付の位置に混ぜる。★は銘柄の優先度、押すと銘柄の詳細
// ・去年の今ごろ：過去の同じ月・週（エクセルの区切りの週）で、メモのある記録を新しい年から（最大5年分）。縦の線と丸の時系列
// ・「メモを書く」は今日の月ページを、今日の区切りの週の一覧で開く（#/month/<年>/<月>?w=<週>。表示の好みは変えない）
import { h, clear, fmtMd, stars, wdName, icon } from './dom.js';
import { parseYmd } from '../core/util.js';
import { alive, currentWeek, calWeek, nextCalWeek, rangeItems, pastSameWeek, unscheduledCount } from '../core/model.js';
import { pickDaily } from '../core/daily.js';
import { monthHash } from './view-month.js';
import { NOTES_KIND, noteLinkInfo, noteLinkEl } from './view-notes.js';
import { stockHash, stockEventItems, stockMergeItems, stockInCount, stockResetFilter, stockEvIcon } from './view-stocks.js';

let homeDailyDay = '';
let homeDailyOffset = 0;   // 「次へ」で送った数。日が替われば 0 に戻す

const homeImp = i => Number(i.importance) || 0;

export function renderHome(ctx, el) {
  const cw = currentWeek(ctx.today);   // 月の中の区切りの週（タイルの行き先・去年の今ごろ・メモを書く）
  const tw = calWeek(ctx.today);       // 今週：今日を含む日曜〜土曜
  const nw = nextCalWeek(tw);
  const cal = ctx.cal();
  ctx.setTitle(`${parseYmd(tw.from).y}年 ${homeMd(tw.from)}〜${homeMd(tw.to)}`);
  const thisItems = homeWithStocks(ctx, tw, rangeItems(ctx.db, tw.from, tw.to, cal));
  const nextItems = homeWithStocks(ctx, nw, rangeItems(ctx.db, nw.from, nw.to, cal));
  el.appendChild(h('div', { class: 'stack home' },
    homeTiles(ctx, cw, thisItems, nextItems),
    homeDaily(ctx),
    h('div', { class: 'h-weeks' },
      homeWeek(ctx, '今週', tw, thisItems, 'this-week'), homeWeek(ctx, '来週', nw, nextItems, 'next-week')),
    homeLastYear(ctx, cw, cal),
    h('div', { class: 'btns' },
      h('a', { class: 'btn primary', 'data-role': 'write-memo', href: monthHash(cw.year, cw.month, { w: cw.week }) }, 'メモを書く', icon('arrow')))));
}

// '2026-12-13' → '12/13'（見出し）
function homeMd(date) {
  const { m, d } = parseYmd(date);
  return `${m}/${d}`;
}

// その範囲のイベントに銘柄の予定を日付の位置で混ぜる。
// stockMergeItems は月・週だけで位置を決めるので、年をまたぐ範囲は年ごとに混ぜてから古い年の順につなぐ
function homeWithStocks(ctx, { from, to }, items) {
  const sitems = stockEventItems(ctx, from, to);
  const years = [...new Set(items.concat(sitems).map(i => i.year))].sort((a, b) => a - b);
  return years.flatMap(y => stockMergeItems(items.filter(i => i.year === y), sitems.filter(s => s.year === y)));
}

// 数字のタイル。未入力の日程は 12月に1件以上あるときだけ（今までの注意のお知らせの代わり）
function homeTiles(ctx, cw, thisItems, nextItems) {
  const month = monthHash(cw.year, cw.month);
  // 見出しは折り返してよい所で分けて渡す（スマホの狭いタイルで語の途中で折れない）
  const tile = (role, label, n, href, pink, onclick) => h('a', { class: pink ? 'h-tile pink' : 'h-tile', 'data-role': role, href, onclick },
    h('span', { class: 'h-tile-k' }, label.map(c => (typeof c === 'string' ? h('span', { class: 'h-k' }, c) : c))),
    h('span', { class: 'h-tile-v' }, String(n), h('small', {}, '件')));
  // 今週と来週の両方に出る物（時期だけ・日付の無い物）は1件と数える
  const top = new Set(thisItems.concat(nextItems).filter(i => homeImp(i) >= 3).map(i => `${i.year}:${i.key}`)).size;
  const tiles = [
    tile('tile-week', ['今週の', 'イベント'], thisItems.length, month, false),
    tile('tile-top', ['今週・来週の', h('span', { class: 'h-k h-star' }, '★★★')], top, month, false),
    tile('tile-stocks', ['価格帯に', '入った銘柄'], stockInCount(ctx), stockHash(), false, stockResetFilter),
  ];
  if (cw.month === 12) {
    const n = unscheduledCount(ctx.db, cw.year + 1);
    if (n > 0) tiles.push(tile('unscheduled', ['来年の日程が', '未入力'], n, `#/settings?sec=schedule&year=${cw.year + 1}`, true));
  }
  return h('div', { class: tiles.length > 3 ? 'h-tiles n4' : 'h-tiles' }, tiles);
}

// 今日の1件の文字の大きさ：短い文は大きく、長い文・複数行は段階的に下げる（下限 20px は CSS）
function homeDailySize(text) {
  const len = [...String(text)].length;
  const lines = String(text).split('\n').length;
  if (len > 40 || lines > 2) return 'h-daily-text long';
  if (len > 20 || lines > 1) return 'h-daily-text mid';
  return 'h-daily-text';
}

function homeDaily(ctx) {
  if (homeDailyDay !== ctx.today) {
    homeDailyDay = ctx.today;
    homeDailyOffset = 0;
  }
  const list = alive(ctx.db.master.notes).filter(n => String(n.text || '').trim() !== '');
  const box = h('section', { class: 'h-daily', 'data-role': 'daily' });
  const draw = () => {
    clear(box);
    const n = pickDaily(list, ctx.today, homeDailyOffset);
    if (!n) {
      delete box.dataset.id;
      box.append(h('h2', { class: 'h-daily-lbl' }, '今日の1件'), h('div', { class: 'hint' }, 'ルール・格言はまだ無い'),
        h('a', { href: '#/notes/rule' }, 'ルール・格言を書く'));
      return;
    }
    box.dataset.id = n.id;
    const K = NOTES_KIND[n.kind] || NOTES_KIND.rule;
    const places = new Map();
    const links = (n.links || []).map(l => noteLinkEl(noteLinkInfo(ctx, l, places)));
    // append は null を「null」の文字にするので、無い物は除いてから渡す
    box.append(...[
      h('div', { class: 'h-daily-head' }, h('h2', { class: 'h-daily-lbl' }, `今日の1件・${K.name}`),
        h('button', { type: 'button', class: 'btn small', 'data-role': 'daily-next', disabled: list.length < 2, onclick: () => {
          homeDailyOffset++;
          draw();
        } }, '次へ')),
      h('div', { class: homeDailySize(n.text) }, n.text),
      n.reason ? h('div', { class: 'h-daily-sub' }, `${K.reason}：`, n.reason) : null,
      links.length ? h('div', { class: 'h-daily-sub' }, 'きっかけ：', links) : null].filter(Boolean));
  };
  draw();
  return box;
}

// 日付のタイル：上に月、中に日、下に曜日。目安の日付は枠を破線。
// 時期（期間）・日付の無い物は日の代わりに「中旬」「未定」などの文字。日付が複数なら最初の日（全部は行の下の段に出す）
function homeDateTile(i) {
  if (i.dateKind !== 'period' && i.dates.length) {
    const first = i.dates[0];
    const { m, d } = parseYmd(first);
    const guess = i.dateKind === 'guess';
    return h('span', { class: guess ? 'h-dt guess' : 'h-dt', 'data-role': 'date-tile', title: guess ? `${fmtMd(first)} 目安の日付` : fmtMd(first) },
      h('span', { class: 'h-dt-m' }, `${m}月`), h('span', { class: 'h-dt-n' }, String(d)), h('span', { class: 'h-dt-w' }, wdName(first)));
  }
  const word = i.dateKind === 'period'
    ? (i.dateText || `${i.period.from}〜${i.period.to}日`)
    : (i.dateText || '未定');
  return h('span', { class: 'h-dt word', 'data-role': 'date-tile' }, h('span', { class: 'h-dt-m' }, `${i.month}月`), h('span', { class: 'h-dt-x' }, word));
}

function homeRow(i) {
  if (i.stock) {
    return h('a', { class: `h-row imp${i.importance} stock`, 'data-role': 'home-item', 'data-key': i.key, href: stockHash({ s: i.stock.id }) },
      homeDateTile(i), h('span', { class: 'h-main' }, h('span', { class: 'h-title' }, stockEvIcon(), i.title)),
      h('span', { class: 'h-imp' }, stars(i.importance)));
  }
  const many = i.dateKind !== 'period' && i.dates.length > 1 ? i.dates.map(fmtMd).join('・') : '';
  const memo = i.memo.trim() ? 'メモあり' : '';
  return h('a', { class: `h-row imp${i.importance}`, 'data-role': 'home-item', 'data-key': i.key, href: monthHash(i.year, i.month, { d: i.key }) },
    homeDateTile(i),
    h('span', { class: 'h-main' }, h('span', { class: 'h-title' }, i.title),
      many || memo ? h('span', { class: 'h-sub' }, many ? h('span', { class: 'h-dates' }, many) : null, memo ? h('span', { class: 'h-memo' }, memo) : null) : null),
    h('span', { class: 'h-imp' }, stars(i.importance)));
}

// wk は { from, to }（日曜〜土曜）
function homeWeek(ctx, label, wk, list, role) {
  const items = list.slice().sort((a, b) => homeImp(b) - homeImp(a));   // 同じ重要度は月ページの並び
  const top = items.filter(i => homeImp(i) >= 3);
  const rest = items.filter(i => homeImp(i) < 3);
  const fy = parseYmd(wk.from).y;
  const cap = `${fy === parseYmd(ctx.today).y ? '' : `${fy}年 `}${fmtMd(wk.from)}〜${fmtMd(wk.to)}`;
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
  return h('section', { class: 'card h-week', 'data-role': role }, h('h2', {}, label, h('span', { class: 'h-cap' }, cap)), body);
}

function homeLastYear(ctx, cw, cal) {
  const past = pastSameWeek(ctx.db, cw, cal);
  return h('section', { class: 'card h-last', 'data-role': 'last-year' },
    h('h2', {}, '去年の今ごろ', h('span', { class: 'h-cap' }, `${cw.month}月第${cw.week}週`)),
    past.length ? h('div', { class: 'h-tl' }, past.map(g => h('div', { class: 'h-past', 'data-year': g.year },
      h('div', { class: 'h-past-year' }, `${g.year}年`),
      g.items.map(i => h('a', { class: 'h-past-item', 'data-key': i.key, href: monthHash(g.year, i.month, { d: i.key }) },
        h('span', { class: 'h-past-title' }, i.title), h('span', { class: 'h-past-memo' }, i.memo))))))
      : h('div', { class: 'hint' }, 'メモのある記録はまだ無い'));
}
