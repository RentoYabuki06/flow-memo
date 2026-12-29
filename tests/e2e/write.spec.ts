import { expect, test } from "@playwright/test";
import { area, card, cards, menu, noOverflow, PNG, write } from "./helpers";

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test.describe("スマートフォン", () => {
  test.use(phone);
  test("初回起動で本文を1回タップすれば、タイトルなしで書ける", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("書いたものは、ここに新しい順で並びます。")).toBeVisible();
    await area(page).tap();
    await page.keyboard.insertText("一文だけ残す");
    await page.getByRole("button", { name: "保存", exact: true }).tap();
    await expect(card(page, "一文だけ残す")).toBeVisible();
    await page.reload();
    await expect(cards(page)).toHaveCount(1);
    await noOverflow(page);
    await page.getByRole("button", { name: "メニュー" }).tap();
    await expect(page.locator("dialog[open] [aria-current=date]")).toHaveAttribute("data-level", "1");
    await page.getByRole("link", { name: "統計", exact: true }).tap();
    await page.getByRole("button", { name: "メニュー", exact: true }).tap();
    await page.getByRole("button", { name: "メニューを閉じる" }).tap();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "統計" })).toBeVisible();
  });

  test("スクロール中も1タップで書け、書きかけを引き継ぎ、元の位置に戻れる", async ({ page }) => {
    await page.goto("/");
    for (let i = 0; i < 12; i++) {
      await area(page).tap();
      await page.keyboard.insertText(`メモその${i}\n二行目\n三行目`);
      await page.getByRole("button", { name: "保存", exact: true }).tap();
      await expect(cards(page)).toHaveCount(i + 1);
    }
    await area(page).tap();
    await page.keyboard.insertText("書きかけ");
    await page.getByRole("button", { name: "閉じる" }).tap();
    await page.evaluate(() => window.scrollTo(0, 700));
    await page.getByRole("button", { name: "書く", exact: true }).tap();
    await expect(area(page)).toBeFocused();
    await expect(area(page)).toHaveValue("書きかけ");
    await page.getByRole("button", { name: "閉じる" }).tap();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - 700)).toBeLessThan(5);
  });

  test("キーボードで画面が縮んでも、カーソルと保存ボタンが見える", async ({ page }) => {
    await page.goto("/");
    await area(page).tap();
    await page.keyboard.insertText(Array.from({ length: 60 }, (_, i) => `${i}行目`).join("\n"));
    await page.setViewportSize({ width: 390, height: 460 });
    const save = (await page.getByRole("button", { name: "保存", exact: true }).boundingBox())!;
    const box = (await area(page).boundingBox())!;
    expect(save.y + save.height).toBeLessThanOrEqual(460);
    expect(box.y + box.height).toBeLessThanOrEqual(save.y);
    expect(await area(page).evaluate((e: HTMLTextAreaElement) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(40);
  });
});

test("日本語の変換確定では送信も改行もされず、明示した保存で1件だけ増える", async ({ page }) => {
  await page.goto("/");
  await area(page).click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "きょうは", selectionStart: 4, selectionEnd: 4 });
  // 変換中の Enter と ⌘/Ctrl + Enter
  await area(page).dispatchEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true, ctrlKey: true, bubbles: true });
  await area(page).dispatchEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true, bubbles: true });
  await cdp.send("Input.insertText", { text: "今日は" });
  await expect(area(page)).toHaveValue("今日は");
  await expect(cards(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("👨‍👩‍👧がき");
  await expect(area(page)).toHaveValue("今日は\n👨‍👩‍👧がき");
  await expect(page.getByLabel("6文字")).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Enter");
  await expect(cards(page)).toHaveCount(1);
  await area(page).fill("二重タップ");
  await page.getByRole("button", { name: "保存", exact: true }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click(); });
  await expect(cards(page)).toHaveCount(2);
  await area(page).fill(" 　\n ");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
});

test("長文の途中で再読み込みしても原稿が残り、集中モードでも選択範囲と本文を保つ", async ({ page }) => {
  await page.goto("/");
  const long = "書いている途中の文章。".repeat(500);
  await area(page).fill(long);
  await page.reload(); // 自動保存の待ち時間より前に切る
  await expect(area(page)).toHaveValue(long);
  await area(page).evaluate((e: HTMLTextAreaElement) => { e.focus(); e.setSelectionRange(3, 9); });
  await page.getByRole("button", { name: "集中モード", exact: true }).click();
  expect(await area(page).evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd, document.activeElement === e])).toEqual([3, 9, true]);
  await expect(area(page)).toHaveValue(long);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "設定" }).click();
  await page.getByRole("button", { name: "印刷用の画面を開く" }).click();
  await page.getByRole("button", { name: "戻る" }).click();
  await page.getByRole("link", { name: "すべてのメモ" }).click();
  await expect(area(page)).toHaveValue(long);
});

test("端末への保存に失敗しても文章が残り、再試行できる", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    const w = window as unknown as { broken: boolean };
    w.broken = true;
    IDBObjectStore.prototype.put = function (...a) {
      if (w.broken) throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, a as Parameters<typeof put>);
    };
  });
  await area(page).fill("消えてはいけない文章");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "端末に保存できませんでした" })).toBeVisible();
  await expect(page.getByRole("button", { name: "本文をコピー" })).toBeVisible();
  await expect(area(page)).toHaveValue("消えてはいけない文章");
  await expect(cards(page)).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { broken: boolean }).broken = false));
  await page.getByRole("button", { name: "再試行" }).click();
  await expect(card(page, "消えてはいけない文章")).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
});

test("編集・履歴・ピン留め・ゴミ箱・完全削除", async ({ page }) => {
  await page.goto("/");
  await write(page, "古いメモ");
  await write(page, "新しいメモ");
  await menu(page, "古いメモ", "編集");
  const edit = page.getByRole("textbox", { name: "本文", exact: true }).nth(1);
  await edit.fill("古いメモを直した");
  await edit.press("Control+Enter");
  await expect(cards(page).nth(1)).toContainText("古いメモを直した"); // 並び順は変わらない
  await menu(page, "古いメモを直した", "編集履歴");
  await page.getByRole("button", { name: "この版に戻す" }).click();
  await expect(cards(page).nth(1)).toHaveText(/古いメモ$/);
  await menu(page, "古いメモ", "ピン留め");
  await expect(cards(page).first()).toContainText("古いメモ");
  await menu(page, "新しいメモ", "ゴミ箱に移す");
  await expect(cards(page)).toHaveCount(1);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(cards(page)).toHaveCount(2);
  await menu(page, "新しいメモ", "ゴミ箱に移す");
  await page.getByRole("link", { name: "ゴミ箱" }).click();
  await page.getByRole("button", { name: "完全に削除", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "完全に削除", exact: true }).click();
  await expect(page.getByText("ゴミ箱は空です。")).toBeVisible();
  await expect(page.getByTestId("total-メモ")).toHaveText("1");
});

test("書式・画像・安全な描画", async ({ page }) => {
  const errors: string[] = [];
  page.on("dialog", (d) => { errors.push(d.message()); void d.dismiss(); });
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await area(page).click();
  await page.keyboard.type("- a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(area(page)).toHaveValue("- a\n- b\n");
  await page.keyboard.insertText("<img src=x onerror=alert(1)> [x](javascript:alert(2)) javascript:alert(3) https://example.com/?a=1");
  await page.locator('input[type=file][accept*=png]').setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: PNG }, { name: "b.png", mimeType: "image/png", buffer: Buffer.from("<svg onload=alert(1)>") }]);
  await expect(page.getByText("PNG・JPEG・WebP・GIFの画像だけ添付できます。")).toBeVisible();
  await expect(page.getByAltText("添付する画像")).toHaveCount(1);
  await page.reload();
  await expect(page.getByAltText("添付する画像")).toHaveCount(1);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(cards(page).locator("li")).toHaveCount(2);
  expect(await cards(page).locator("a[target=_blank]").evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).href))).toEqual(["https://example.com/?a=1"]);
  await page.getByRole("button", { name: "画像を拡大" }).click();
  await expect(page.getByRole("dialog", { name: "画像" }).getByAltText("添付画像")).toBeVisible();
  expect(errors).toEqual([]);
});

test("2つの画面で同時に書いても、どちらの下書きも失わない", async ({ page, context }) => {
  await page.goto("/");
  const other = await context.newPage();
  await other.goto("/");
  await area(page).fill("画面Aの文章");
  await page.waitForTimeout(700);
  await area(other).fill("画面Bの文章");
  await other.waitForTimeout(700);
  await other.reload();
  await expect(area(other)).toHaveValue("画面Bの文章");
  await expect(other.getByText("別の画面で書きかけだった文章があります")).toBeVisible();
  await other.getByRole("button", { name: "メモとして保存" }).click();
  await expect(card(other, "画面Aの文章")).toBeVisible();
  await expect(card(page, "画面Aの文章")).toBeVisible(); // 他のタブにも反映される
});
