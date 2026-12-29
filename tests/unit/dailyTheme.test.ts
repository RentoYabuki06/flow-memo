import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openQuestions, pickQuestion, pickTheme } from "@/lib/dailyTheme";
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
