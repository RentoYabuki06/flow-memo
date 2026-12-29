import list from "./themes.json";

export const THEMES: readonly string[] = list;

/** 端末の日付で決める。一巡するまで同じテーマは出ない。scripts/sw.template.js の themeIndex と同じ計算。 */
export function themeIndex(now = new Date()): number {
  return Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000) % THEMES.length;
}

export function themeAt(n: unknown): string | null {
  return typeof n === "number" && Number.isInteger(n) ? (THEMES[n] ?? null) : null;
}
