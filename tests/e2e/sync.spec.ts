import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { LOCAL, SYNC } from "../../playwright.config";
import { area, card, cards, EMU, menu, newDevice, PNG, seed, signIn, synced, write } from "./helpers";

const mail = () => `u${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`;
const ready = (p: import("@playwright/test").Page) => p.evaluate(async () => {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
});

test("オフラインで再起動して書け、再接続後に別端末へちょうど1件だけ届く", async ({ browser }) => {
  const email = mail();
  const a = await newDevice(browser, email);
  const b = await newDevice(browser, email);
  await write(a.page, "つながっているとき");
  await synced(a.page);
  await ready(a.page);
  await a.page.close();
  await a.ctx.setOffline(true);
  const page = await a.ctx.newPage();
  await page.goto(`${SYNC}/?write=1`);
  await expect(card(page, "つながっているとき")).toBeVisible();
  await write(page, "機内で書いた #旅");
  await menu(page, "機内で書いた", "編集");
  await area(page).nth(1).fill("機内で書いて直した #旅");
  await area(page).nth(1).press("Control+Enter");
  await expect(page.getByTestId("sync-status")).toContainText("同期待ち 2件");
  await a.ctx.setOffline(false);
  await synced(page);
  await synced(page);
  await synced(b.page);
  await expect(cards(b.page)).toHaveCount(2);
  await expect(card(b.page, "機内で書いて直した")).toHaveCount(1);
  expect((await (await fetch(`${EMU}/__test/count?email=${email}`)).json()).n).toBe(2);
  await a.ctx.close();
  await b.ctx.close();
});

test("2端末の競合で両方の原稿が残り、画面から選べる", async ({ browser }) => {
  const email = mail();
  const a = await newDevice(browser, email);
  await write(a.page, "初稿");
  await a.page.locator('input[type=file][accept*=png]').first().setInputFiles({ name: "a.png", mimeType: "image/png", buffer: PNG });
  await write(a.page, "画像つき");
  await synced(a.page);
  const b = await newDevice(browser, email);
  await synced(b.page);
  await expect(card(b.page, "画像つき").getByAltText("添付画像")).toBeVisible();
  await b.ctx.setOffline(true);
  for (const [d, text] of [[a, "Macで書いた続き"], [b, "スマホで書いた続き"]] as const) {
    await menu(d.page, "初稿", "編集");
    await area(d.page).nth(1).fill(text);
    await area(d.page).nth(1).press("Control+Enter");
    await expect(card(d.page, text)).toBeVisible();
  }
  await synced(a.page);
  await b.ctx.setOffline(false);
  await synced(b.page);
  await b.page.getByRole("link", { name: /別の端末の変更と重なった/ }).click();
  await expect(b.page.getByText("Macで書いた続き")).toBeVisible();
  await expect(b.page.getByText("スマホで書いた続き")).toBeVisible();
  await b.page.getByRole("button", { name: "両方残す" }).click();
  await synced(b.page);
  await synced(a.page);
  await expect(cards(a.page)).toHaveCount(3);
  await a.ctx.close();
  await b.ctx.close();
});

test("端末のメモは本人が選んで取り込み、別の利用者には何も見えない", async ({ browser }) => {
  const [u1, u2] = [mail(), mail()];
  const { ctx, page } = await newDevice(browser);
  await write(page, "ログイン前のメモ");
  await area(page).fill("ログイン前の書きかけ");
  await signIn(page, u1);
  await expect(page.getByText("「この端末のみ」に保存したメモが1件あります。")).toBeVisible();
  await page.getByRole("button", { name: "取り込む", exact: true }).click();
  await page.goto(`${SYNC}/#/`);
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText("ログイン前の書きかけ")).toBeVisible();
  await area(page).fill("一人目の下書き");
  await write(page, "一人目の秘密 #秘密");
  await synced(page);
  await area(page).fill("一人目の書きかけ");

  await page.goto(`${SYNC}/#/settings`);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
  await signIn(page, u2);
  await page.goto(`${SYNC}/#/`);
  await expect(area(page)).toHaveValue("");
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator("aside")).not.toContainText("秘密");
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").fill("秘密");
  await expect(page.getByText("条件に合うメモはありません。")).toBeVisible();

  // 一人目が戻ると、書きかけも含めて元どおり
  await signOutAndIn(page, u1);
  await expect(area(page)).toHaveValue("一人目の書きかけ");
  await expect(cards(page)).toHaveCount(2);
  await ctx.close();
});

async function signOutAndIn(page: import("@playwright/test").Page, email: string) {
  await page.goto(`${SYNC}/#/settings`);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
  await signIn(page, email);
  await page.goto(`${SYNC}/#/`);
}

test("バックアップを別の端末に復元すると一致し、読み直しても重複しない", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  await a.goto(LOCAL);
  await seed(a, 120);
  await a.goto(`${LOCAL}/#/`);
  await write(a, "履歴のあるメモ");
  await menu(a, "履歴のあるメモ", "編集");
  await area(a).nth(1).fill("直したメモ");
  await area(a).nth(1).press("Control+Enter");
  await a.goto(`${LOCAL}/#/settings`);
  const [dl] = await Promise.all([a.waitForEvent("download"), a.getByRole("button", { name: "書き出す" }).click()]);
  const zip = { name: "b.zip", mimeType: "application/zip", buffer: await readFile(await dl.path()) };
  const b = await (await browser.newContext()).newPage();
  await b.goto(`${LOCAL}/#/settings`);
  for (const added of [121, 0]) {
    await b.locator('input[type=file][accept*=zip]').setInputFiles(zip);
    await expect(b.getByTestId("backup-total")).toHaveText("121件");
    await expect(b.getByTestId("backup-added")).toHaveText(`${added}件`);
    await b.getByRole("button", { name: "復元する" }).click();
    await expect(b.getByText(`${added}件を復元しました`)).toBeVisible();
  }
  const dump = (p: typeof a) => p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open("flow-memo:local"); r.onsuccess = () => ok(r.result); });
    const all = (t: string) => new Promise<Record<string, unknown>[]>((ok) => { const r = db.transaction(t).objectStore(t).getAll(); r.onsuccess = () => ok(r.result); });
    const images = await Promise.all((await all("attachments")).map(async (x) => [x.id, x.memoId, [...new Uint8Array(await (x.blob as Blob).arrayBuffer())].join()]));
    return { memos: await all("memos"), versions: await all("versions"), images, pins: await all("tagPins") };
  });
  const [x, y] = [await dump(a), await dump(b)];
  expect([x.memos.length, x.versions.length, x.images.length, x.pins.length]).toEqual([121, 1, 5, 1]);
  expect(x.memos.filter((m) => (m.quotes as unknown[]).length).length).toBeGreaterThan(3);
  expect(y).toEqual(x);
  await b.goto(`${LOCAL}/#/`);
  await menu(b, "直したメモ", "編集履歴");
  await expect(b.getByRole("dialog").getByText("履歴のあるメモ")).toBeVisible();
});

test("1万件でも入力・検索・一覧が使える", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await (await browser.newContext()).newPage();
  await page.goto(LOCAL);
  let t = Date.now();
  await seed(page, 10_000);
  const load = Date.now() - t;
  t = Date.now();
  await page.goto(`${LOCAL}/?r=1#/`);
  await area(page).click();
  const open = Date.now() - t;
  await expect(page.getByTestId("total-メモ")).toHaveText("10,000");
  const typing = await area(page).evaluate(async (el: HTMLTextAreaElement) => {
    el.focus();
    const times: number[] = [];
    for (let i = 0; i < 60; i++) {
      const s = performance.now();
      document.execCommand("insertText", false, "あ");
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      times.push(performance.now() - s);
    }
    return times.sort((a, b) => a - b)[56]!;
  });
  t = Date.now();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("total-メモ")).toHaveText("10,001");
  const save = Date.now() - t;
  await page.keyboard.press("Control+k");
  t = Date.now();
  await page.getByRole("searchbox").fill("昆布 うどん");
  await expect(page.getByTestId("result-count")).toBeVisible();
  await expect(cards(page).first().locator("mark").first()).toBeVisible();
  const search = Date.now() - t;
  console.log(`1万件: 復元 ${load}ms / 起動→入力可能 ${open}ms / 入力95パーセンタイル ${typing.toFixed(1)}ms / 保存 ${save}ms / 検索 ${search}ms`);
  expect(typing).toBeLessThan(50);
  expect(save).toBeLessThan(1500);
  expect(search).toBeLessThan(1500);
});
