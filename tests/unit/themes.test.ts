import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { themeAt, themeIndex, THEMES } from "@/lib/themes";

describe("毎日のテーマ", () => {
  it("一巡するまで同じテーマが出ない", () => {
    const seen = THEMES.map((_, i) => themeIndex(new Date(2026, 11, 30 + i, 7)));
    expect(new Set(seen).size).toBe(THEMES.length);
    expect(new Set(THEMES).size).toBe(THEMES.length);
  });
  it("同じ日のうちは変わらず、日付が変わると次に進む", () => {
    const morning = themeIndex(new Date(2026, 11, 30, 0, 0));
    expect(themeIndex(new Date(2026, 11, 30, 23, 59))).toBe(morning);
    expect(themeIndex(new Date(2026, 11, 31, 0, 0))).toBe((morning + 1) % THEMES.length);
  });
  it("通知側とアプリ側で同じテーマになる", () => {
    const src = /function themeIndex[\s\S]*?\n}/.exec(readFileSync("scripts/sw.template.js", "utf8"))![0];
    const inSw = new Function("THEMES", `${src}; return themeIndex;`)(THEMES) as typeof themeIndex;
    for (let h = 0; h < 5000; h += 7) {
      const at = new Date(Date.UTC(2026, 11, 30, h));
      expect(inSw(at)).toBe(themeIndex(at));
    }
  });
  it("範囲外の番号は無視する", () => {
    for (const n of [-1, 100, 1.5, NaN, "1", undefined]) expect(themeAt(n)).toBeNull();
  });
});
