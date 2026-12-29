export const DEFAULT_TZ = "Asia/Tokyo";

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** 指定タイムゾーンでの日付キー（YYYY-MM-DD）。 */
export function dayKey(at: number, tz: string): string {
  let f = dayFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormatters.set(tz, f);
  }
  return f.format(at);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 月曜を 0 とする曜日。 */
export function weekday(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

export function formatDay(day: string, withYear = true): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${withYear ? `${y}年` : ""}${m}月${d}日（${WEEKDAYS[weekday(day)]}）`;
}

export function formatMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${y}年${m}月`;
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatDateTime(at: number, tz: string): string {
  let f = timeFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("ja-JP", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    timeFormatters.set(tz, f);
  }
  return `${dayKey(at, tz).replace(/-/g, "/")} ${f.format(at)}`;
}

export function monthDays(month: string): string[] {
  const out: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("ja-JP", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
