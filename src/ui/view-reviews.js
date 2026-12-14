// 振り返り（設計書 8.5）。#/reviews/<年>（?m=<月> でその欄へ。0 は年の総括）
// 月のページの「年の振り返り」から開く下の画面（ナビには置かない）。先頭の「月に戻る」はその年の今月（過去の年なら12月）の月ページ
// 年の総括（rv-00）と 1〜12月（rv-01〜rv-12）の欄を縦に並べ、その場で直す（打つたびに保存、欄を離れたらすぐ保存を試みる）
import { h, bindValue } from './dom.js';
import { parseYmd } from '../core/util.js';
import { alive } from '../core/model.js';

const rvId = m => `rv-${String(m).padStart(2, '0')}`;

export function renderReviews(ctx, el, route) {
  const y = Number(route.parts[1]);
  ctx.setTitle(`${y}年の振り返り`);
  const ty = parseYmd(ctx.today).y;
  const years = [...new Set([...Object.keys(ctx.db.years).map(Number), ty, ty + 1, y])].filter(Number.isFinite).sort((a, b) => a - b);
  const yearSel = h('select', { class: 'fld', 'data-role': 'year', 'aria-label': '年', value: String(y),
    onchange: e => ctx.go(`#/reviews/${e.target.value}`) }, years.map(v => h('option', { value: v }, `${v}年`)));
  // 年のデータは読み直し・統合で別の物に替わるので、その都度 ctx.db から引く
  const textOf = m => {
    const yd = ctx.db.years[y];
    const r = yd ? alive(yd.reviews).find(x => x.id === rvId(m)) : null;
    return r ? r.text || '' : '';
  };
  const box = m => {
    const name = m ? `${m}月` : `${y}年の総括`;
    const ta = bindValue(h('textarea', { class: 'fld', rows: m ? 3 : 5, 'data-role': m ? 'review' : 'year-review', 'data-month': m || null,
      'aria-label': name }), () => textOf(m));
    ta.addEventListener('input', () => ctx.edit(`years/${y}.json`, 'reviews', { id: rvId(m), month: m, text: ta.value, deleted: false },
      m ? `${y}年${m}月 振り返りを更新` : `${y}年 総括を更新`));
    ta.addEventListener('change', () => ctx.sync.flush());
    return h('section', { class: 'card r-sec', 'data-sec': m }, h('h2', {}, name), ta);
  };
  const secs = Array.from({ length: 13 }, (_, m) => box(m));
  const back = h('a', { class: 'btn small', 'data-role': 'back-month', href: `#/month/${y}/${y < ty ? 12 : parseYmd(ctx.today).m}` }, '月に戻る');
  el.appendChild(h('div', { class: 'stack reviews' }, h('div', { class: 'r-head' }, back, yearSel), secs));
  const want = Number(route.params.get('m'));
  if (route.params.has('m') && Number.isInteger(want) && want >= 0 && want <= 12) {
    secs[want].classList.add('sel');
    secs[want].scrollIntoView({ block: 'start' });
  }
}
