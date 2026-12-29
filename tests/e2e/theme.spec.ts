import { expect, test } from "@playwright/test";
import { LOCAL, SYNC } from "../../playwright.config";
import themes from "../../src/lib/themes.json" with { type: "json" };
import { area, card, EMU, newDevice, noOverflow, signIn, synced } from "./helpers";

const mail = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`;

test("通知のリンクから開くと、テーマが添えられた入力欄で書けて、別端末にも届く", async ({ browser }) => {
  const email = mail();
  const a = await newDevice(browser, email, { viewport: { width: 375, height: 812 } });
  await a.page.goto(`${SYNC}/?theme=3`);
  await expect(area(a.page)).toBeFocused();
  await expect(a.page.getByText(themes[3]!)).toBeVisible();
  await expect(a.page).toHaveURL(/^[^?]*$/);
  await area(a.page).fill("続いているのは、朝の散歩だけ");
  await a.page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(card(a.page, "朝の散歩だけ")).toContainText(themes[3]!);
  await synced(a.page);
  const b = await newDevice(browser, email);
  await synced(b.page);
  await expect(card(b.page, "朝の散歩だけ")).toContainText(themes[3]!);
  await expect(card(b.page, "朝の散歩だけ")).not.toContainText("削除されています");
  await a.ctx.close();
  await b.ctx.close();
});

test("ログインしていなくても今日のテーマで書ける。おかしな番号では何も起きない", async ({ page }) => {
  await page.goto(`${LOCAL}/?theme=999`);
  await expect(page).toHaveURL(/^[^?]*$/);
  await page.goto(`${LOCAL}/#/settings`);
  const box = page.locator("section").filter({ hasText: "毎日のテーマ" });
  const theme = (await box.locator("p").nth(1).textContent())!;
  expect(themes).toContain(theme);
  await box.getByRole("button", { name: "このテーマで書く" }).click();
  await area(page).fill("書いてみた");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.goto(`${LOCAL}/#/`);
  await expect(card(page, "書いてみた")).toContainText(theme);
});

test("通知を受け取る設定、時刻の変更、試し送り、停止ができる", async ({ browser }) => {
  // 検証用のブラウザーは配信サービスにつながらないので、宛先の発行だけを差し替える
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, permissions: ["notifications"] });
  const endpoint = `https://fcm.googleapis.com/fcm/send/${Date.now()}`;
  await ctx.addInitScript((url) => {
    let sub: unknown = null;
    Notification.requestPermission = async () => "granted";
    PushManager.prototype.getSubscription = async () => sub as PushSubscription;
    PushManager.prototype.subscribe = async (o) => {
      if ((o!.applicationServerKey as Uint8Array).length !== 65) throw new Error("key");
      sub = { endpoint: url, unsubscribe: async () => { sub = null; return true; } };
      return sub as PushSubscription;
    };
  }, endpoint);
  const page = await ctx.newPage();
  await signIn(page, mail());
  await page.getByRole("button", { name: "この端末で通知を受け取る" }).click();
  await expect(page.getByText("毎日07:00ごろに届きます")).toBeVisible();
  const time = page.getByLabel("朝の通知（今日のテーマ）");
  await expect(time).toHaveValue("07:00");
  const saved = page.waitForResponse((r) => r.url().includes("push_settings") && r.request().method() === "POST");
  await time.fill("08:30");
  expect((await saved).ok()).toBe(true);
  await page.getByRole("button", { name: "朝の通知を試す" }).click();
  await expect(page.getByText("送りました")).toBeVisible();
  const pushed = async () => ((await (await fetch(`${EMU}/__test/pushed`)).json()).endpoints as string[]).filter((e) => e === endpoint).length;
  expect(await pushed()).toBe(1);
  await noOverflow(page);
  if (process.env.SHOT) await page.locator("section").filter({ hasText: "毎日のテーマ" }).screenshot({ path: process.env.SHOT });
  await page.getByRole("button", { name: "この端末では止める" }).click();
  await expect(page.getByRole("button", { name: "この端末で通知を受け取る" })).toBeVisible();
  await page.getByRole("button", { name: "この端末で通知を受け取る" }).click();
  await expect(time).toHaveValue("08:30");
  const night = page.getByLabel("夜の通知（明日の朝のテーマを決める）");
  await expect(night).toHaveValue("22:00");
  await page.getByRole("button", { name: "夜の通知だけ止める" }).click();
  await page.getByRole("button", { name: "夜にも「明日の朝のテーマ」を聞いてもらう" }).click();
  await expect(night).toHaveValue("22:00");
  await ctx.close();
});

test("届いた合図で、今日のテーマが通知に出る", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["notifications"] });
  const page = await ctx.newPage();
  await page.goto(LOCAL);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  const cdp = await ctx.newCDPSession(page);
  const id = new Promise<string>((ok) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations[0] && ok(e.registrations[0].registrationId)));
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: LOCAL, registrationId: await id, data: "" });
  const read = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body })));
  await expect.poll(read).toHaveLength(1);
  const [n] = await read();
  expect(n!.title).toBe("今日、このテーマで書いてみませんか");
  expect(themes).toContain(n!.body);
  await ctx.close();
});

test("思いついたことを「？」で残すと、次の通知に出て、そこから書ける", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["notifications"], viewport: { width: 375, height: 812 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(LOCAL);
  await area(page).click();
  await page.getByRole("button", { name: "考えたいこと（#問い）にする" }).click();
  await area(page).pressSequentially("なぜ朝は書けるのか");
  await expect(area(page)).toHaveValue("なぜ朝は書けるのか #問い");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(card(page, "なぜ朝は書けるのか")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  await page.goto(`${LOCAL}/#/settings`);
  await expect(page.getByText("まだ届いていないもの 1件")).toBeVisible();
  if (process.env.SHOT2) await page.locator("section").filter({ hasText: "毎日のテーマ" }).screenshot({ path: process.env.SHOT2 });

  const cdp = await ctx.newCDPSession(page);
  const id = new Promise<string>((ok) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations[0] && ok(e.registrations[0].registrationId)));
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: LOCAL, registrationId: await id, data: "" });
  const read = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ body: n.body, data: n.data as { question?: string } })));
  await expect.poll(read).toHaveLength(1);
  const [n] = await read();
  expect(n!.body).toBe("なぜ朝は書けるのか");

  await page.goto(`${LOCAL}/?question=${n!.data.question}`);
  await expect(area(page)).toBeFocused();
  await area(page).fill("静かだから");
  if (process.env.SHOT3) await page.screenshot({ path: process.env.SHOT3 });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(card(page, "静かだから")).toContainText("なぜ朝は書けるのか");
  await page.goto(`${LOCAL}/#/settings`);
  await expect(page.getByText("まだ届いていないもの 0件")).toBeVisible();
  await ctx.close();
});

test("夜の通知から明日の朝のテーマを決めると、朝の通知に最優先で出る", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["notifications"], viewport: { width: 375, height: 812 } });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date("2026-12-30T22:00:00+09:00") });
  await page.goto(LOCAL);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => null));
  const cdp = await ctx.newCDPSession(page);
  const id = new Promise<string>((ok) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations[0] && ok(e.registrations[0].registrationId)));
  await cdp.send("ServiceWorker.enable");
  // 通知を出す側の時計は変えられないので、朝か夜かと「出す日」を渡して確かめる
  const push = async (kind: string) => {
    await page.evaluate(async (k) => (await caches.open("daily-theme")).put("/__theme/trial", new Response(JSON.stringify({ kind: k, until: 9e15 }))), kind);
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: LOCAL, registrationId: await id, data: "" });
  };
  const read = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body]));
  await push("night");
  await expect.poll(async () => (await read())[0]?.[0]).toBe("明日の朝は、何をテーマに書きますか");

  await page.goto(`${LOCAL}/#/tomorrow`);
  const input = page.getByLabel("明日の朝は、何をテーマに書きますか");
  await input.fill("仕事で大事にしたいこと");
  await page.getByRole("button", { name: "これに決める" }).click();
  await expect(page.getByRole("status")).toContainText("仕事で大事にしたいこと");
  await page.getByLabel("別のテーマに変える").fill("来年やめること");
  await page.getByRole("button", { name: "これに決める" }).click();
  await expect(page.getByRole("status")).toContainText("来年やめること");
  await page.getByRole("button", { name: "「仕事で大事にしたいこと」にする" }).click();
  await expect(page.getByRole("status")).toContainText("仕事で大事にしたいこと");
  await noOverflow(page);
  if (process.env.SHOT4) await page.screenshot({ path: process.env.SHOT4 });
  const chosen = await page.evaluate(async () => (await (await caches.open("daily-theme")).match("/__theme/chosen"))!.json());
  expect(chosen.day).toBe(Math.floor(Date.UTC(2026, 11, 31) / 86400000));
  const today = Math.floor((Date.now() + 9 * 3600_000) / 86400000);
  await page.evaluate(async (c) => (await caches.open("daily-theme")).put("/__theme/chosen", new Response(JSON.stringify(c))), { ...chosen, day: today });
  await push("morning");
  await expect.poll(async () => (await read())[0]?.[1]).toBe("仕事で大事にしたいこと");
  await ctx.close();
});
