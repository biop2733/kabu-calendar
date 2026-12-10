// 試験と画面確認で使う見本データ。内容はすべて架空（実データ・個人の記録は入れない）
// sampleDb() は呼ぶたびに新しい物を返す（試験の中で書き換えてよい）

const T0 = '2026-01-05T00:00:00.000Z';

const cat = (id, name, order) => ({ id, name, order, updatedAt: T0, deleted: false });
const rule = (r, shift = 'none') => ({ kind: 'rule', rule: r, shift });
const tpl = (id, month, week, order, dateText, dateRule, categoryId, title, impact, importance, active = true) =>
  ({ id, month, week, order, dateText, dateRule, categoryId, title, impact, importance, active, updatedAt: T0, deleted: false });
// 定例への記録（id は e-<定例id>。位置は持たない）
const rec = (templateId, title, memo, date = '', deleted = false) =>
  ({ id: `e-${templateId}`, templateId, date, title, memo, updatedAt: T0, deleted });
// 臨時の記録（位置と中身を自身で持つ）
const adhoc = (id, date, title, month, week, dateText, categoryId, impact, importance, memo, deleted = false) =>
  ({ id, templateId: null, date, title, month, week, dateText, categoryId, impact, importance, memo, updatedAt: T0, deleted });

export const SQ_TITLE = 'メジャーSQ（先物・オプション同時）';
// 画面では文字のまま、CSV では1つのセルに収まるべき文（タグ・改行・カンマ・引用符）
export const TRICKY_MEMO = '見本：<img src=x onerror=alert(1)>\n2行目, "二重引用" と \'単引用\'';

export function sampleDb() {
  return {
    master: {
      schema: 1,
      categories: [
        cat('c1', '決算', 1), cat('c2', '経済指標', 2), cat('c3', '金融政策', 3), cat('c4', '需給', 4),
        cat('c5', '季節性・アノマリー', 5), cat('c6', '配当・優待', 6), cat('c7', 'その他', 7)],
      templates: [
        tpl('t-01-1-01', 1, 1, 1, '1/4（休業日なら次の営業日）', rule({ type: 'days', days: [4] }, 'next'),
          'c5', '大発会', '見本：年初の売買が集まる', 2),
        tpl('t-03-1-02', 3, 1, 2, '上旬', { kind: 'period', from: 1, to: 10 },
          'c7', '見本：廃止した定例', '見本：今は見ていない', 1, false),
        tpl('t-03-2-01', 3, 2, 1, '第2金曜', rule({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'),
          'c4', SQ_TITLE, '見本：清算の売買で値が飛びやすい', 3),
        tpl('t-03-3-01', 3, 3, 1, '公表日程', { kind: 'scheduled', guess: null, shift: 'none' },
          'c3', 'FOMC', '見本：結果は日本時間の翌朝', 3),
        tpl('t-03-4-01', 3, 4, 1, '月末の2営業日前', rule({ type: 'lastBD', back: 2 }),
          'c6', '権利付最終日', '見本：配当取りの買いが入りやすい', 3),
        tpl('t-05-1-01', 5, 1, 1, '5月中', { kind: 'period', from: 1, to: 31 },
          'c5', 'Sell in May', '見本：夏に向けて手じまいの話が増える', 2),
        tpl('t-12-2-01', 12, 2, 1, '第2金曜', rule({ type: 'nthWeekday', n: 2, weekday: 5 }, 'prev'),
          'c4', SQ_TITLE, '見本：年内最後のメジャーSQ', 3),
        tpl('t-12-3-01', 12, 3, 1, '公表日程（目安は第3水曜）',
          { kind: 'scheduled', guess: { type: 'nthWeekday', n: 3, weekday: 3 }, shift: 'none' },
          'c3', 'FOMC', '見本：年内最後の会合', 3),
      ],
      notes: [
        { id: 'n-sample01-0001', kind: 'rule', text: '見本：SQ週は新規の買いを急がない', reason: '見本：清算の売買で値が飛ぶため',
          links: [{ year: 2025, entryId: 'e-t-03-2-01' }], createdAt: T0, updatedAt: T0, deleted: false },
        { id: 'n-sample02-0002', kind: 'rule', text: '見本：臨時の会見の前は持ち高を減らす', reason: '見本：取り消した記録がきっかけ',
          links: [{ year: 2026, entryId: 'a-sample03-0003' }], createdAt: T0, updatedAt: T0, deleted: false },   // 削除印付きの記録へのリンク
        { id: 'n-sample03-0003', kind: 'proverb', text: '見本：休むも相場', reason: '見本：相場の言い伝え',
          links: [], createdAt: T0, updatedAt: T0, deleted: false },
      ],
      holidayOverrides: [],
    },
    years: {
      2024: { schema: 1, year: 2024, reviews: [], entries: [
        rec('t-03-2-01', SQ_TITLE, '見本：2024年3月のSQは静か'),
        rec('t-12-2-01', SQ_TITLE, '見本：2024年12月は年末にかけて買い戻し')] },
      2025: { schema: 1, year: 2025, reviews: [], entries: [
        rec('t-03-1-02', '見本：廃止した定例', '見本：廃止する前の記録'),
        rec('t-03-2-01', SQ_TITLE, '見本：2025年3月のSQ値は前日の終値より上'),
        rec('t-12-2-01', SQ_TITLE, '見本：2025年12月はSQ前に売りが先行')] },
      2026: { schema: 1, year: 2026,
        entries: [
          rec('t-03-3-01', 'FOMC', '見本：据え置き。発表の翌日に反発', '2026-03-18'),
          adhoc('a-sample01-0001', '2026-03-24', '見本：臨時の会見', 3, 4, '', 'c7', '見本：前日に予定が出た', 2, '見本：会見のあと円高'),
          adhoc('a-sample02-0002', '', '見本：日付未定の催し', 3, 3, '中旬', 'c7', '', 1, TRICKY_MEMO),
          adhoc('a-sample03-0003', '2026-03-10', '見本：取り消した記録', 3, 2, '', 'c7', '', 1, '見本：消した', true)],
        reviews: [{ id: 'rv-03', month: 3, text: '見本：3月はSQ週に値動きが荒かった', updatedAt: T0, deleted: false }] },
    },
  };
}

// localStorage の代わり（メモリ上の控え）
export function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: k => { m.delete(String(k)); },
    clear: () => { m.clear(); },
    key: i => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}
