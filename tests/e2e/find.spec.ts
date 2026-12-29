import { expect, test } from "@playwright/test";
import { area, card, cards, menu, noOverflow, seed, write } from "./helpers";

test("日本時間 23:59 と翌 00:01 が別のマスに入り、編集・削除・復元で集計が一致する", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-28T23:58:00+09:00") });
  await page.goto("/");
  const cell = (d: string) => page.locator(`aside [data-day="${d}"]`);
  await page.clock.setFixedTime(new Date("2026-12-28T23:59:00+09:00"));
  await area(page).fill("朝に書く。 #習慣");
  await area(page).press("Control+Enter");
  await expect(cards(page)).toHaveCount(1);
  await area(page).fill("同じ日の二件目");
  await area(page).press("Control+Enter");
  await expect(cards(page)).toHaveCount(2);
  await page.clock.setFixedTime(new Date("2026-12-29T00:01:00+09:00"));
  await area(page).fill("日付が変わった");
  await area(page).press("Control+Enter");
  await expect(cards(page)).toHaveCount(3);
  await expect(cell("2026-12-28")).toHaveAttribute("aria-label", /2件 12文字/);
  await expect(cell("2026-12-29")).toHaveAttribute("aria-label", /1件 7文字/);
  await expect(page.getByTestId("total-文字")).toHaveText("19");
  await expect(page.getByTestId("total-執筆日")).toHaveText("2");
  await menu(page, "同じ日の二件目", "編集");
  const edit = area(page).nth(1);
  await edit.fill("二件目");
  await edit.press("Control+Enter");
  await expect(cell("2026-12-28")).toHaveAttribute("aria-label", /2件 8文字/);
  await expect(cell("2026-12-29")).toHaveAttribute("aria-label", /1件 7文字/);
  await menu(page, "日付が変わった", "ゴミ箱に移す");
  await expect(cell("2026-12-29")).toHaveAttribute("data-level", "0");
  await page.getByRole("link", { name: "統計", exact: true }).click();
  await expect(page.getByTestId("stat-現在の連続")).toHaveText("1日"); // 今日は空でも昨日まで続いている
  await expect(page.getByTestId("stat-原稿用紙換算")).toHaveText("0.0枚");
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.getByTestId("stat-現在の連続")).toHaveText("2日");
  await expect(page.getByTestId("stat-文字")).toHaveText("15字");
  await cell("2026-12-28").click();
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByTestId("result-count")).toHaveText("2件・8文字");
  await page.reload();
  await expect(page.getByTestId("result-count")).toHaveText("2件・8文字");
});

test("検索・タグ・引用がつながる", async ({ page }) => {
  await page.goto("/");
  await write(page, "ペプチドの収率が低い #研究/ペプチド");
  await write(page, "研究とは関係のない散歩 #散歩");
  await write(page, "Ｃ＃の勉強 C# https://example.com/#anchor");
  // タグの候補を選ぶ
  await area(page).click();
  await page.keyboard.type("装置が直った #研");
  await expect(page.getByRole("option", { name: /#研究\/ペプチド/ })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(area(page)).toHaveValue("装置が直った #研究 ");
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toHaveCount(4);

  await page.locator("aside").getByRole("link", { name: /^研究/ }).click();
  await expect(cards(page)).toHaveCount(2); // 親タグは子を含む
  await page.getByRole("button", { name: "名前を変える" }).click();
  await page.getByLabel("新しい名前").fill("実験");
  await page.getByRole("button", { name: "変更", exact: true }).click();
  await expect(card(page, "#実験/ペプチド")).toBeVisible();
  await page.getByRole("button", { name: "タグを固定" }).click();
  await expect(page.getByText("固定したタグ")).toBeVisible();

  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").fill("収率 ﾍﾟﾌﾟﾁﾄﾞ");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).locator("mark").first()).toHaveText("ペプチド");
  await page.getByRole("button", { name: "条件", exact: true }).click();
  await page.getByLabel("この日まで").fill("2020-01-01");
  await expect(page.getByText("条件に合うメモはありません。")).toBeVisible();
  await page.getByRole("button", { name: "条件を外す: 終了日" }).click();
  await expect(cards(page)).toHaveCount(1);
  await page.getByRole("button", { name: "すべて解除" }).click();
  await expect(cards(page)).toHaveCount(4);
  await expect(card(page, "研究とは関係のない散歩")).toBeVisible(); // 本文の「研究」は変わらない
  await page.getByRole("link", { name: /タグなし/ }).click();
  await expect(cards(page)).toHaveCount(1);
  await page.getByRole("link", { name: "すべてのメモ" }).click();

  // @ で引用
  await area(page).click();
  await page.keyboard.type("温度が原因だった@収率");
  await page.getByRole("option", { name: /収率が低い/ }).click();
  await expect(area(page)).toHaveValue("温度が原因だった");
  await expect(page.getByLabel("8文字", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await card(page, "温度が原因だった").getByRole("link", { name: /引用元を開く/ }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "このメモを引用したメモ" })).toBeVisible();
  await page.getByRole("link", { name: /温度が原因だった/ }).click();
  await expect(cards(page)).toContainText("温度が原因だった");
  await page.goBack();
  await expect(cards(page)).toContainText("収率が低い");
});

test("問いから引用して書き始められる", async ({ page }) => {
  await page.goto("/");
  await write(page, "なぜ朝は書けるのか #問い");
  await page.getByRole("link", { name: /^問い/ }).first().click();
  await page.getByRole("button", { name: "この問いで書く" }).click();
  await expect(area(page)).toBeFocused();
  await page.keyboard.insertText("静かだから");
  await page.keyboard.press("Control+Enter");
  await page.getByRole("link", { name: "すべてのメモ" }).click();
  await expect(card(page, "静かだから")).toContainText("なぜ朝は書けるのか");
  await expect(cards(page)).toHaveCount(2);
});

test("今日の振り返りは同じ日に同じ組と位置を保つ", async ({ page }) => {
  await page.goto("/#/review");
  await expect(page.getByText("読み返せるメモは、明日からここに届きます。")).toBeVisible();
  await seed(page, 60);
  await page.goto("/#/review");
  await expect(page.getByTestId("review-position")).toHaveText("・1 / 8");
  await page.getByRole("button", { name: "次", exact: true }).click();
  await page.getByRole("button", { name: "次", exact: true }).click();
  await expect(page.getByTestId("review-position")).toHaveText("・3 / 8");
  const text = await cards(page).textContent();
  await page.reload();
  await expect(page.getByTestId("review-position")).toHaveText("・3 / 8");
  expect(await cards(page).textContent()).toBe(text);
  await page.getByRole("button", { name: "引用して書く" }).click();
  await page.keyboard.insertText("今ならこう考える");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("review-position")).toHaveText("・3 / 8");
  await expect(page.getByTestId("total-メモ")).toHaveText("61");
});

test("一覧の読み位置は、詳細から戻っても保たれる", async ({ page }) => {
  await page.goto("/");
  await seed(page, 200);
  await page.goto("/#/");
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(150);
  }
  const target = cards(page).nth(60);
  await target.scrollIntoViewIfNeeded();
  const id = await target.getAttribute("data-memo");
  const box = page.locator(`article[data-memo="${id}"]`);
  const before = (await box.boundingBox())!.y;
  await box.locator("header a").click();
  await expect(cards(page)).toHaveCount(1);
  await page.goBack();
  await expect(box).toBeInViewport();
  expect(Math.abs((await box.boundingBox())!.y - before)).toBeLessThan(120);
});

for (const [w, h] of [[390, 844], [360, 800], [320, 640], [1440, 900]] as const) {
  test(`画面幅 ${w}×${h} ではみ出さない`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, isMobile: w < 900, baseURL: "http://localhost:4310" });
    const page = await ctx.newPage();
    await page.goto("/");
    await noOverflow(page);
    await seed(page, 80);
    for (const v of ["", "stats", "review", "random", "settings", "trash", "?tag=研究", `print/${new Date().toISOString().slice(0, 7)}`]) {
      await page.goto(`/#/${v}`);
      await page.waitForTimeout(150);
      await noOverflow(page);
    }
    await page.goto("/#/stats");
    await page.getByRole("button", { name: "1年" }).click();
    await noOverflow(page);
    // 文字を200%に拡大
    await page.goto("/#/");
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await noOverflow(page);
    await ctx.close();
  });
}
