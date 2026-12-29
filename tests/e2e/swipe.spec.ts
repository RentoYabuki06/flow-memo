import { expect, test, type Page } from "@playwright/test";
import { area, write } from "./helpers";

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

async function swipe(p: Page, from: [number, number], to: [number, number], hold = false) {
  const cdp = await p.context().newCDPSession(p);
  const at = (x: number, y: number) => ({ touchPoints: [{ x, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", ...at(...from) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", ...at(from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8) });
    await p.waitForTimeout(16);
  }
  if (hold) return () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("右へスワイプするとメニューが開き、左へスワイプすると閉じる", async ({ page }) => {
  await page.goto("/");
  await area(page).click();
  await area(page).fill("スワイプの確認");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "メモを書く" })).toBeHidden(); // 保存が終わって入力欄が閉じるまで待つ
  const menu = page.getByRole("dialog", { name: "メニュー" });
  const left = async () => Math.round((await menu.boundingBox())!.x);

  const release = (await swipe(page, [60, 500], [200, 505], true))!;
  await expect(menu).toBeVisible();
  expect(await left()).toBeLessThan(-50); // 途中では指の位置まで
  await release();
  await expect.poll(left).toBe(0);
  await swipe(page, [250, 500], [60, 505]);
  await expect(menu).toBeHidden();

  // 閉じたあとも、ボタンから普通に開ける
  await page.getByRole("button", { name: "メニュー", exact: true }).click();
  await expect.poll(left).toBe(0);
  await menu.getByRole("link", { name: "統計", exact: true }).click();
  await expect(menu).toBeHidden();
  await swipe(page, [60, 700], [250, 705]);
  await expect(menu).toBeVisible();
});

test("縦のスクロール、右半分、左向き、書いている最中のスワイプでは開かない", async ({ page }) => {
  await page.goto("/");
  for (let i = 0; i < 6; i++) await write(page, `${i}\n一行目\n二行目\n三行目`);
  const menu = page.getByRole("dialog", { name: "メニュー" });
  await swipe(page, [100, 600], [130, 300]);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
  await swipe(page, [300, 500], [370, 500]);
  await swipe(page, [150, 500], [10, 500]);
  await expect(menu).toBeHidden();
  await page.getByRole("button", { name: /書く/ }).last().click();
  await expect(page.getByRole("dialog", { name: "メモを書く" })).toBeVisible();
  await swipe(page, [60, 400], [260, 400]);
  await expect(menu).toBeHidden();
});
