import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayNumber, nextMorning, openQuestions, pickQuestion, pickTheme } from "@/lib/dailyTheme";
import { toggleQuestion, type Edit } from "@/lib/edit";
import { MemoIndex } from "@/lib/store";
import { THEMES } from "@/lib/themes";
import type { Memo } from "@/lib/types";

const memo = (id: string, body: string, createdAt: number, extra: Partial<Memo> = {}): Memo =>
  ({ id, body, createdAt, updatedAt: createdAt, quotes: [], attachmentIds: [], pinnedAt: null, trashedAt: null, purgedAt: null, ...extra });

describe("考えたいこと", () => {
  it("書き終えたもの、ゴミ箱、ほかのタグを除き、新しい順に並べる", () => {
    const index = new MemoIndex("Asia/Tokyo");
    index.put([
      memo("a", "古い問い #問い", 1), memo("b", "新しい問い\n#問い #研究", 2), memo("c", "書いた問い #問い", 3), memo("d", "捨てた問い #問い", 4, { trashedAt: 5 }),
      memo("e", "答え", 6, { quotes: [{ id: "c", text: "" }] }), memo("f", "別 #問い合わせ", 7), memo("g", "#問い", 8),
    ]);
    expect(openQuestions(index)).toEqual([{ id: "b", text: "新しい問い #研究" }, { id: "a", text: "古い問い" }]);
  });

  it("1日に1つ出し、同じ日は変えず、なくなったらテーマ集に戻る。通知側も同じ結果になる", () => {
    const src = /function pickQuestion[\s\S]*?\n}/.exec(readFileSync("scripts/sw.template.js", "utf8"))![0];
    const inSw = new Function(`${src}; return pickQuestion;`)() as typeof pickQuestion;
    const q = [{ id: "b", text: "B" }, { id: "a", text: "A" }];
    for (const [asked, want] of [[{}, "b"], [{ b: 10 }, "b"], [{ b: 9 }, "a"], [{ a: 10 }, "a"], [{ a: 9, b: 8 }, undefined]] as const) {
      expect(pickQuestion(q, asked, 10)?.id).toBe(want);
      expect(inSw(q, asked, 10)?.id).toBe(want);
    }
    expect(THEMES).toContain(pickTheme([], {}).text);
    // 前の晩に決めたものが最優先。別の日のもの、もうないものは使わない
    for (const f of [pickQuestion, inSw]) {
      expect(f(q, { b: 10 }, 10, { id: "a", day: 10 })?.id).toBe("a");
      expect(f(q, { a: 5 }, 10, { id: "a", day: 10 })?.id).toBe("a");
      expect(f(q, {}, 10, { id: "a", day: 9 })?.id).toBe("b");
      expect(f(q, {}, 10, { id: "x", day: 10 })?.id).toBe("b");
    }
  });

  it("夜に決めたら翌朝、日付が変わってから決めたらその朝に出す", () => {
    const d = dayNumber(new Date(2026, 11, 30, 12));
    expect(nextMorning(420, new Date(2026, 11, 30, 22, 0))).toBe(d + 1);
    expect(nextMorning(420, new Date(2026, 11, 31, 0, 30))).toBe(d + 1);
    expect(nextMorning(420, new Date(2026, 11, 31, 7, 0))).toBe(d + 2);
  });

  it("届いた時刻から、朝の合図か夜の合図かを見分ける", () => {
    const src = /function kindAt[\s\S]*?\n}/.exec(readFileSync("scripts/sw.template.js", "utf8"))![0];
    const kindAt = new Function(`${src}; return kindAt;`)() as (m: number, morning: number, night: number | null) => string;
    for (const [m, want] of [[420, "morning"], [419, "morning"], [599, "morning"], [1320, "night"], [1319, "night"], [1439, "night"], [30, "night"]] as const)
      expect(kindAt(m, 420, 1320)).toBe(want);
    expect(kindAt(1320, 420, null)).toBe("morning");
  });

  it("ボタンで末尾にタグを付け外しし、カーソルは動かない", () => {
    const run = (s: string, at: number) => {
      const e: Edit = toggleQuestion(s, at);
      return [s.slice(0, e.from) + e.insert + s.slice(e.to), e.selStart];
    };
    expect(run("", 0)).toEqual([" #問い", 0]);
    expect(run("なぜAPI", 5)).toEqual(["なぜAPI #問い", 5]);
    expect(run("なぜAPI #問い", 5)).toEqual(["なぜAPI", 5]);
    expect(run("なぜ #問い", 6)).toEqual(["なぜ", 2]);
    expect(run("#問い のあと", 7)).toEqual([" のあと", 4]);
  });
});
