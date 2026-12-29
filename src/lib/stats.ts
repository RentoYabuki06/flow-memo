import { addDays, weekday } from "./dates";

export type DayStat = { count: number; chars: number };
export type DayStats = Map<string, DayStat>;

/** 1件分の増減だけを反映する。全件の再集計はしない。 */
export function applyDelta(stats: DayStats, day: string, count: number, chars: number): void {
  const cur = stats.get(day) ?? { count: 0, chars: 0 };
  const next = { count: cur.count + count, chars: cur.chars + chars };
  if (next.count <= 0) stats.delete(day);
  else stats.set(day, next);
}

export function streaks(days: Iterable<string>, today: string): { current: number; longest: number } {
  const set = new Set(days);
  let longest = 0;
  for (const d of set) {
    if (set.has(addDays(d, -1))) continue;
    let n = 1;
    for (let c = addDays(d, 1); set.has(c); c = addDays(c, 1)) n++;
    longest = Math.max(longest, n);
  }
  // 今日がまだ空でも、昨日まで続いていれば途切れていない
  let current = 0;
  for (let c = set.has(today) ? today : addDays(today, -1); set.has(c); c = addDays(c, -1)) current++;
  return { current, longest };
}

export type Summary = { count: number; chars: number; days: number };

export function summarize(stats: DayStats, prefix = ""): Summary {
  const s = { count: 0, chars: 0, days: 0 };
  for (const [day, v] of stats) {
    if (!day.startsWith(prefix)) continue;
    s.count += v.count;
    s.chars += v.chars;
    s.days += 1;
  }
  return s;
}

/** 月別（7）または年別（4）の集計。新しい順。 */
export function groupBy(stats: DayStats, len: 4 | 7): [string, Summary][] {
  const m = new Map<string, Summary>();
  for (const [day, v] of stats) {
    const k = day.slice(0, len);
    const s = m.get(k) ?? { count: 0, chars: 0, days: 0 };
    s.count += v.count;
    s.chars += v.chars;
    s.days += 1;
    m.set(k, s);
  }
  return [...m].sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

export function manuscriptPages(chars: number): string {
  return (chars / 400).toFixed(1);
}

export type HeatMetric = "count" | "chars";

export function heatLevel(stat: DayStat | undefined, metric: HeatMetric): 0 | 1 | 2 | 3 | 4 {
  if (!stat || stat.count === 0) return 0;
  const [a, b, c] = metric === "count" ? [2, 4, 7] : [200, 600, 1500];
  const v = metric === "count" ? stat.count : stat.chars;
  return v < a! ? 1 : v < b! ? 2 : v < c! ? 3 : 4;
}

/** 列＝週（月曜始まり）、古い週から今週へ。未来の日は null。 */
export function heatWeeks(today: string, weeks: number): (string | null)[][] {
  const monday = addDays(today, -weekday(today));
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = addDays(monday, (w - weeks + 1) * 7 + d);
      return day > today ? null : day;
    }),
  );
}
