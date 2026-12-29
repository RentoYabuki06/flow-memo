import { expect, test } from "@playwright/test";
import { SYNC } from "../../playwright.config";
import { openMail, signIn } from "./helpers";

test("登録、確認、ログイン、パスワードの再設定ができる", async ({ browser }) => {
  const email = `auth${Date.now()}@example.com`;
  const page = await (await browser.newContext()).newPage();
  const login = page.getByRole("button", { name: "ログイン", exact: true });
  await page.goto(`${SYNC}/#/settings`);
  await page.getByRole("button", { name: "初めて使う" }).click();
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel(/^パスワード/).fill("first-password");
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByText("確認メールを送りました。")).toBeVisible();

  await page.getByLabel(/^パスワード/).fill("first-password");
  await login.click();
  await expect(page.getByText("メールアドレスの確認が済んでいません。")).toBeVisible();

  // 確認リンクで戻っても自動ではログインせず、URLから値を消す
  await page.goto("about:blank");
  await page.goto(await openMail(email));
  await expect(page.getByText("メールアドレスを確認しました。")).toBeVisible();
  expect(page.url()).toBe(`${SYNC}/#/settings`);
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel(/^パスワード/).fill("wrong-password");
  await login.click();
  await expect(page.getByText("メールアドレスかパスワードが違います。")).toBeVisible();

  await page.getByRole("button", { name: "パスワードを忘れた" }).click();
  await page.getByRole("button", { name: "再設定メールを送る" }).click();
  await expect(page.getByText("再設定用のメールが届きます。")).toBeVisible();
  await page.goto("about:blank");
  await page.goto(await openMail(email));
  await expect(page.getByText(`${email} のパスワードを決めてください。`)).toBeVisible();
  expect(page.url()).not.toContain("token");
  await page.getByLabel(/^新しいパスワード/).fill("second-password");
  await page.getByRole("button", { name: "変更してログイン" }).click();
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();

  const other = await (await browser.newContext()).newPage();
  await signIn(other, email, "second-password");
});
