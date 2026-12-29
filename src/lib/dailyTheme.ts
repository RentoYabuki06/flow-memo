/**
 * 今日のテーマを選ぶ。自分で残した「問い」を新しい順に1日1つ、なくなったら用意したテーマ集から出す。
 * 通知を出す側（sw.template.js）はアプリが閉じていても動くため、候補と出した記録を Cache Storage で受け渡す。
 */
import type { MemoIndex } from "./store";
import { excerpt } from "./text";
import { THEMES, themeIndex } from "./themes";
import { QUESTION_TAG } from "./tags";

export type Question = { id: string; text: string };
export type DailyTheme = { text: string; id?: string };
/** 問いのメモID → 通知した日（端末の日付の通し番号） */
export type Asked = Record<string, number>;

const STORE = "daily-theme";
const QUEUE = "/__theme/queue";
const ASKED = "/__theme/asked";

/** まだ引用して書いていない問い。新しい順。 */
export function openQuestions(index: MemoIndex): Question[] {
  const text = (body: string) => excerpt(body.replace(/[#＃]問い(?![\p{L}\p{N}\p{M}_\-ー・/／])/gu, ""));
  return index
    .active()
    .filter((m) => m.tagKeys.has(QUESTION_TAG) && !index.citing(m.id).some((c) => !c.trashedAt))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 200)
    .map((m) => ({ id: m.id, text: text(m.body) }))
    .filter((q) => q.text);
}

export const dayNumber = (now = new Date()) => Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);

/** scripts/sw.template.js の pickQuestion と同じ計算。 */
export function pickQuestion(queue: Question[], asked: Asked, day: number): Question | undefined {
  return queue.find((q) => asked[q.id] === day) ?? queue.find((q) => asked[q.id] === undefined);
}

export function pickTheme(queue: Question[], asked: Asked, now = new Date()): DailyTheme {
  return pickQuestion(queue, asked, dayNumber(now)) ?? { text: THEMES[themeIndex(now)]! };
}

export async function readAsked(): Promise<Asked> {
  try {
    return ((await (await (await caches.open(STORE)).match(ASKED))?.json()) as Asked | undefined) ?? {};
  } catch {
    return {};
  }
}

let last = "";
export async function shareQuestions(queue: Question[]) {
  const json = JSON.stringify(queue);
  if (json === last || typeof caches === "undefined") return;
  last = json;
  await (await caches.open(STORE)).put(QUEUE, new Response(json));
}
