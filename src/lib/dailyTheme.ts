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
const CHOSEN = "/__theme/chosen";
const SCHEDULE = "/__theme/schedule";
const TRIAL = "/__theme/trial";

/** 前の晩に決めたテーマと、それを出す日 */
export type Chosen = { id: string; day: number };
export type Schedule = { morning: number; night: number | null; tz: string };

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
export function pickQuestion(queue: Question[], asked: Asked, day: number, chosen?: Chosen): Question | undefined {
  return (chosen?.day === day ? queue.find((q) => q.id === chosen.id) : undefined) ?? queue.find((q) => asked[q.id] === day) ?? queue.find((q) => asked[q.id] === undefined);
}

export function pickTheme(queue: Question[], asked: Asked, chosen?: Chosen, now = new Date()): DailyTheme {
  return pickQuestion(queue, asked, dayNumber(now), chosen) ?? { text: THEMES[themeIndex(now)]! };
}

/** 次の朝の通知がある日。日付が変わっても、朝の時刻までは「今日」。 */
export function nextMorning(morning: number, now = new Date()): number {
  return dayNumber(now) + (now.getHours() * 60 + now.getMinutes() < morning ? 0 : 1);
}

async function read<T>(key: string): Promise<T | undefined> {
  try {
    return (await (await (await caches.open(STORE)).match(key))?.json()) as T | undefined;
  } catch {
    return undefined;
  }
}
const put = async (key: string, value: unknown) => (await caches.open(STORE)).put(key, new Response(JSON.stringify(value)));

export const readAsked = async () => (await read<Asked>(ASKED)) ?? {};
export const readChosen = () => read<Chosen>(CHOSEN);
export const chooseTheme = (c: Chosen) => put(CHOSEN, c);
export const readSchedule = () => read<Schedule>(SCHEDULE);
export const shareSchedule = (s: Schedule) => put(SCHEDULE, s);
/** 試し送りのとき、どちらの通知として出すかを伝える */
export const shareTrial = (kind: "morning" | "night") => put(TRIAL, { kind, until: Date.now() + 120_000 });

let last = "";
export async function shareQuestions(queue: Question[]) {
  const json = JSON.stringify(queue);
  if (json === last || typeof caches === "undefined") return;
  last = json;
  await put(QUEUE, queue);
}
