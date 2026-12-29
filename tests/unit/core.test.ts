import { describe, expect, it } from "vitest";
import { countChars, extractTags, findTags, highlightRanges, isValidTagPath, normalizeForSearch, parseBody, renameTagInText } from "@/lib/text";
import { dayKey } from "@/lib/dates";
import { heatWeeks, manuscriptPages, streaks } from "@/lib/stats";
import { MemoIndex, pinnedFirst } from "@/lib/store";
import { EMPTY_FILTER, filterFromParams, filterToParams, matcher } from "@/lib/search";
import { DEFAULT_REVIEW, pickReview } from "@/lib/review";
import { findRelated } from "@/lib/related";
import type { Memo } from "@/lib/types";

const memo = (id: string, body: string, at: string, extra: Partial<Memo> = {}): Memo => ({
  id, body, quotes: [], attachmentIds: [], createdAt: Date.parse(at), updatedAt: Date.parse(at),
  pinnedAt: null, trashedAt: null, purgedAt: null, ...extra,
});

describe("文字数", () => {
  it.each([
    ["朝に書く。 #習慣", 5],
    ["", 0],
    ["　 \n\n", 0],
    ["**太字**です", 4],
    ["- りんご\n- みかん", 6],
    ["1. 一\n2. 二", 2],
    ["👨‍👩‍👧‍👦家族", 3],
    ["か\u3099き", 2],
    ["🇯🇵と👍🏽", 3],
    ["𠮷野家", 3],
    ["葛\u{e0100}城", 2],
    ["#研究/ペプチド #問い", 0],
  ])("%j は %i 文字", (s, n) => expect(countChars(s)).toBe(n));
});

describe("タグ", () => {
  it.each<[string, string[]]>([
    ["#研究/ペプチド と #問い", ["研究/ペプチド", "問い"]],
    ["＃あとで書く", ["あとで書く"]],
    ["今日は良い日。#習慣", ["習慣"]],
    ["C#とF# を学ぶ", []],
    ["https://example.com/a#section を読む", []],
    ["https://example.com/#研究 と #研究", ["研究"]],
    ["# 見出し", []],
    ["#1 と #2026年", ["2026年"]],
    ["#Work #work #ＷＯＲＫ", ["Work"]],
    ["#研究／装置/", ["研究/装置"]],
    ["#a#b", ["a"]],
    ["#習慣、#読書。", ["習慣", "読書"]],
  ])("%j", (s, tags) => expect(extractTags(s)).toEqual(tags));

  it("名前変更は該当タグと子孫だけに効き、本文は変えない", () => {
    const s = "研究の話 #研究 #研究/装置 #研究室 https://x.jp/#研究 ＃研究";
    expect(renameTagInText(s, "研究", "仕事/研究")).toBe("研究の話 #仕事/研究 #仕事/研究/装置 #研究室 https://x.jp/#研究 #仕事/研究");
  });
  it("使えない名前を拒む", () => {
    expect(isValidTagPath("研究/装置")).toBe(true);
    for (const s of ["", "a b", "/", "a#b", "12"]) expect(isValidTagPath(s)).toBe(false);
  });
  it("位置を返す", () => expect(findTags("あ #い")[0]).toMatchObject({ start: 2, end: 4 }));
});

describe("本文の解析", () => {
  it("危険なURLはリンクにしない", () => {
    expect(JSON.stringify(parseBody("javascript:alert(1) <img src=x onerror=1>"))).not.toContain('"url"');
  });
  it("箇条書きと番号付き", () => {
    expect(parseBody("- a\n- b\n1. c\nd").map((b) => b.type)).toEqual(["ul", "ol", "p"]);
  });
  it("URLの後ろの句点を含めない", () => {
    const [b] = parseBody("見る https://example.com/a。次");
    expect(b!.type === "p" && b!.lines[0]!.find((n) => n.type === "url")).toMatchObject({ href: "https://example.com/a" });
  });
});

describe("検索", () => {
  const ix = new MemoIndex("Asia/Tokyo");
  ix.put([
    memo("a", "ＡＢＣ予想を読む #研究/数学", "2026-12-01T00:00:00Z"),
    memo("b", "コーヒーと読書", "2026-12-10T00:00:00Z", { attachmentIds: ["x"] }),
    memo("c", "abc **予想** の続き #研究", "2026-12-20T00:00:00Z"),
  ]);
  const run = (f: object) => ix.active().filter(matcher({ ...EMPTY_FILTER, ...f })).map((m) => m.id);
  it("全半角・大小の揺れと AND", () => {
    expect(run({ text: "abc" })).toEqual(["c", "a"]);
    expect(run({ text: "ABC　読む" })).toEqual(["a"]);
  });
  it("親タグは子を含み、除外・日付・画像と組み合わせられる", () => {
    expect(run({ tags: ["研究"] })).toEqual(["c", "a"]);
    expect(run({ tags: ["研究"], notTags: ["研究/数学"] })).toEqual(["c"]);
    expect(run({ text: "abc", from: "2026-12-02", to: "2026-12-31" })).toEqual(["c"]);
    expect(run({ image: "yes" })).toEqual(["b"]);
    expect(run({ untagged: true })).toEqual(["b"]);
  });
  it("条件はURLと往復できる", () => {
    const f = { ...EMPTY_FILTER, text: "a b", tags: ["研究/数学"], notTags: ["x"], from: "2026-01-01", image: "no" as const };
    expect(filterFromParams(filterToParams(f))).toEqual(f);
  });
  it("元の文字列の位置で強調する", () => {
    const s = "これはＡＢＣとｶﾞｽ";
    const r = highlightRanges(s, [normalizeForSearch("abc"), normalizeForSearch("ガス")]);
    expect(r.map((x) => s.slice(x.start, x.end))).toEqual(["ＡＢＣ", "ｶﾞｽ"]);
  });
});

describe("統計", () => {
  it("日本時間 23:59 と翌 00:01 は別の日", () => {
    expect(dayKey(Date.parse("2026-12-29T23:59:00+09:00"), "Asia/Tokyo")).toBe("2026-12-29");
    expect(dayKey(Date.parse("2026-12-30T00:01:00+09:00"), "Asia/Tokyo")).toBe("2026-12-30");
  });
  it("編集・削除・復元を差分で反映する", () => {
    const ix = new MemoIndex("Asia/Tokyo");
    const a = memo("a", "一二三 #x", "2026-12-29T03:00:00Z");
    ix.put([a, memo("b", "四五", "2026-12-29T05:00:00Z")]);
    expect(ix.days.get("2026-12-29")).toEqual({ count: 2, chars: 5 });
    ix.put([{ ...a, body: "一二三四五六" }]);
    expect(ix.days.get("2026-12-29")).toEqual({ count: 2, chars: 8 });
    expect(ix.tags()).toEqual([]);
    ix.put([{ ...a, trashedAt: 1 }]);
    expect(ix.days.get("2026-12-29")).toEqual({ count: 1, chars: 2 });
    ix.put([a]);
    expect(ix.days.get("2026-12-29")).toEqual({ count: 2, chars: 5 });
    ix.put([{ ...a, trashedAt: 1 }, memo("b", "", "2026-12-29T05:00:00Z", { purgedAt: 1 })]);
    expect(ix.days.size).toBe(0);
    expect(ix.chars).toBe(0);
  });
  it("連続日数は今日が空でも昨日まで続いていれば維持する", () => {
    const d = ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-01"];
    expect(streaks(d, "2026-12-29")).toEqual({ current: 4, longest: 4 });
    expect(streaks(d, "2026-12-30")).toEqual({ current: 0, longest: 4 });
  });
  it("ヒートマップは月曜始まりで未来日が空く", () => {
    const w = heatWeeks("2026-12-29", 12); // 火曜
    expect(w).toHaveLength(12);
    expect(w[11]).toEqual(["2026-12-28", "2026-12-29", null, null, null, null, null]);
  });
  it("原稿用紙換算", () => expect(manuscriptPages(1000)).toBe("2.5"));
  it("ピン留めが先頭", () => {
    const ix = new MemoIndex("Asia/Tokyo");
    ix.put([memo("a", "a", "2026-01-01T00:00:00Z", { pinnedAt: 1 }), memo("b", "b", "2026-02-01T00:00:00Z"), memo("c", "c", "2026-03-01T00:00:00Z")]);
    expect(pinnedFirst(ix.active()).map((m) => m.id)).toEqual(["a", "c", "b"]);
  });
});

describe("振り返りと関連", () => {
  const ix = new MemoIndex("Asia/Tokyo");
  ix.put([
    ...Array.from({ length: 30 }, (_, i) => memo(`m${i}`, `記録その${i}`, `2026-11-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`)),
    memo("today", "今日", "2026-12-29T00:00:00Z"),
    memo("p1", "ペプチド合成の収率が低い原因を考える #研究", "2026-10-01T00:00:00Z"),
    memo("p2", "収率が低いのはペプチドの凝集かもしれない #研究", "2026-10-05T00:00:00Z"),
  ]);
  it("今日を含まず重複なく最大8件、同じ日は同じ組", () => {
    const a = pickReview(ix.active(), "2026-12-29", DEFAULT_REVIEW);
    expect(new Set(a).size).toBe(8);
    expect(a).not.toContain("today");
    expect(pickReview(ix.active(), "2026-12-29", DEFAULT_REVIEW)).toEqual(a);
    expect(pickReview(ix.active(), "2026-12-30", DEFAULT_REVIEW)).not.toEqual(a);
    expect(pickReview(ix.active(), "2026-12-29", { ...DEFAULT_REVIEW, tag: "研究" }).sort()).toEqual(["p1", "p2"]);
  });
  it("関連が薄ければ推薦しない", async () => {
    expect((await findRelated(ix.get("p1")!, ix.active())).map((m) => m.id)).toEqual(["p2"]);
    expect(await findRelated(ix.get("today")!, ix.active())).toEqual([]);
  });
});
