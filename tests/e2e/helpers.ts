import { expect, type Browser, type Page } from "@playwright/test";
import { SYNC } from "../../playwright.config";
import { makeSeed } from "../support/seed";

export const EMU = "http://127.0.0.1:54399";
export const area = (p: Page) => p.getByRole("textbox", { name: "本文", exact: true });
export const cards = (p: Page) => p.locator("article[data-memo]");
export const card = (p: Page, text: string) => cards(p).filter({ hasText: text });

export async function write(p: Page, text: string) {
  const n = await p.getByTestId("total-メモ").count() ? Number((await p.getByTestId("total-メモ").textContent())!.replace(/,/g, "")) : null;
  await area(p).click();
  await area(p).fill(text);
  await p.getByRole("button", { name: "保存", exact: true }).click();
  await expect(area(p)).toHaveValue("");
  if (n !== null) await expect(p.getByTestId("total-メモ")).toHaveText((n + 1).toLocaleString());
}

export async function menu(p: Page, text: string, item: string) {
  await card(p, text).first().getByRole("button", { name: "メモの操作" }).click();
  await p.getByRole("menuitem", { name: item, exact: true }).click();
}

export async function seed(p: Page, count: number, at = Date.now()) {
  await p.locator("main header").waitFor(); // 起動が終わってから移動する
  await p.goto(`${new URL(p.url()).origin}/#/settings`);
  await p.locator('input[type=file][accept*=zip]').setInputFiles({ name: "seed.zip", mimeType: "application/zip", buffer: Buffer.from(makeSeed(count, at)) });
  await expect(p.getByTestId("backup-added")).toHaveText(`${count}件`, { timeout: 60_000 });
  await p.getByRole("button", { name: "復元する" }).click();
  await expect(p.getByText(`${count}件を復元しました`)).toBeVisible({ timeout: 120_000 });
}

export const PASSWORD = "test-password-1";
const registered = new Set<string>();

export async function openMail(email: string): Promise<string> {
  return (await (await fetch(`${EMU}/__test/mail?email=${encodeURIComponent(email)}`)).json()).url;
}

async function register(email: string) {
  await fetch(`${EMU}/auth/v1/signup`, { method: "POST", body: JSON.stringify({ email, password: PASSWORD }) });
  await openMail(email);
  registered.add(email);
}

export async function signIn(p: Page, email: string, password = PASSWORD) {
  if (!registered.has(email) && password === PASSWORD) await register(email);
  await p.goto(`${SYNC}/#/settings`);
  await p.getByLabel("メールアドレス").fill(email);
  await p.getByLabel("パスワード").fill(password);
  await p.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(p.getByText(email, { exact: true })).toBeVisible();
}

export async function newDevice(browser: Browser, email?: string, options = {}) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  if (email) {
    await signIn(page, email);
    await page.goto(`${SYNC}/#/`);
  } else await page.goto(SYNC);
  return { ctx, page };
}

export async function synced(p: Page) {
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(p.getByTestId("sync-status")).toHaveText("同期済み", { timeout: 15_000 });
}

export async function noOverflow(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
