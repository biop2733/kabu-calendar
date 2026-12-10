// 日付の土台。日付は 'YYYY-MM-DD' の文字列、計算は Date.UTC で行う（端末の時差に左右されない）

const DAY_MS = 86400000;
const JST_MS = 9 * 3600000;

const pad2 = n => String(n).padStart(2, '0');

// 月・日のはみ出しは Date.UTC と同じく繰り上げる（例：ymd(2026, 2, 29) → '2026-03-01'）
export function ymd(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function parseYmd(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return { y, m, d };
}

const utcOf = s => {
  const { y, m, d } = parseYmd(s);
  return Date.UTC(y, m - 1, d);
};

export function addDays(s, n) {
  return new Date(utcOf(s) + n * DAY_MS).toISOString().slice(0, 10);
}

// 0＝日〜6＝土
export function weekday(s) {
  return new Date(utcOf(s)).getUTCDay();
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// 日本時間の今日
export function jstToday(now) {
  return new Date(now.getTime() + JST_MS).toISOString().slice(0, 10);
}

// ISO 日時 → 日本時間の 'YYYY-MM-DD HH:MM'。読めなければ ''
export function fmtJst(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t + JST_MS).toISOString().slice(0, 16).replace('T', ' ');
}

// '<prefix>-<時刻の36進>-<乱数4桁の36進>'
export function newId(prefix, now = new Date(), rand = Math.random) {
  const r = Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0');
  return `${prefix}-${now.getTime().toString(36)}-${r}`;
}

// 1〜7日＝第1週／8〜14日＝第2週／15〜21日＝第3週／22日〜月末＝第4週
export function weekOfDay(d) {
  return d <= 7 ? 1 : d <= 14 ? 2 : d <= 21 ? 3 : 4;
}
