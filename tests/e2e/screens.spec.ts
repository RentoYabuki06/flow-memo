import { expect, test } from "@playwright/test";
import { area, menu, seed, write } from "./helpers";

// 目視確認と README 用の画面キャプチャ。SCREENS=1 のときだけ撮る
test.skip(!process.env.SCREENS, "SCREENS=1 で実行");

const NOW = Date.parse("2026-12-29T21:10:00+09:00");
for (const [name, w, h] of [["mac", 1440, 900], ["phone", 390, 844], ["small", 360, 800]] as const)
  for (const scheme of ["light", "dark"] as const)
    test(`${name}-${scheme}`, async ({ browser }) => {
      const phone = w < 900;
      const ctx = await browser.newContext({ baseURL: "http://localhost:4310", viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, colorScheme: scheme, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const shot = (s: string) => page.screenshot({ path: `docs/screens/${name}-${s}${scheme === "dark" ? "-dark" : ""}.png` });
      await page.clock.setFixedTime(NOW);
      await page.goto("/");
      await area(page).waitFor();
      await shot("empty");
      await seed(page, 240, NOW);
      await page.goto("/#/");
      await write(page, "朝、テーマを決めずに書きはじめた。窓の外がまだ暗い。 #習慣");
      await expect(page.getByText(/件を復元しました|保存しました/)).toHaveCount(0, { timeout: 15_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot("home");
      if (phone) {
        await page.getByRole("button", { name: "メニュー" }).tap();
        await page.waitForTimeout(300);
        await shot("menu");
        await page.getByRole("button", { name: "メニューを閉じる" }).tap();
      }
      await menu(page, "窓の外がまだ暗い", "引用して書く");
      await page.keyboard.insertText("夜に読み返すと、朝の文章は思ったより正直だった。\n\n- 言い切っている\n- 言い訳がない\n\nなぜだろう #習");
      await page.keyboard.press("Backspace");
      await page.keyboard.insertText("習");
      await shot("write");
      await page.getByRole("button", { name: "閉じる", exact: true }).click();
      for (const v of ["stats", "review", "settings"]) {
        await page.goto(`/#/${v}`);
        await page.waitForTimeout(200);
        await shot(v);
      }
      await page.goto("/#/?q=朝&tag=習慣");
      await page.waitForTimeout(200);
      await shot("search");
      await page.goto("/#/");
      await page.locator("article", { hasText: "続きを読む" }).first().getByRole("button", { name: "続きを読む" }).click();
      await page.locator("article", { hasText: "折りたたむ" }).first().evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 60));
      await shot("long");
      if (scheme === "light") {
        await page.goto("/#/print/2026-12");
        await page.waitForTimeout(200);
        await shot("print");
        if (!phone) await page.pdf({ path: ".tmp/print.pdf", preferCSSPageSize: true });
      }
      await ctx.close();
    });
