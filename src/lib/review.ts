import { addDays } from "./dates";
import type { IndexedMemo } from "./store";
import { tagKey } from "./text";

export type ReviewConfig = { size: number; tag: string; /** 0 は全期間 */ days: number };
export const DEFAULT_REVIEW: ReviewConfig = { size: 8, tag: "", days: 0 };
export type ReviewSet = { day: string; config: ReviewConfig; ids: string[]; at: number };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** 昨日以前のメモから選ぶ。日付を種にするので、同じ日には同じ組になる。 */
export function pickReview(memos: IndexedMemo[], today: string, c: ReviewConfig): string[] {
  const from = c.days ? addDays(today, -c.days) : "";
  const key = c.tag ? tagKey(c.tag) : "";
  return memos
    .filter((m) => m.day < today && m.day >= from && (!key || m.tagKeys.has(key)))
    .map((m) => ({ id: m.id, h: hash(`${today}:${m.id}`) }))
    .sort((a, b) => a.h - b.h || (a.id < b.id ? -1 : 1))
    .slice(0, c.size)
    .map((x) => x.id);
}
