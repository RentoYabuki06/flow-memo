import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../../supabase/functions/daily-theme/handler.ts";
import { startPg, type TestDb } from "../support/pg.ts";

let db: TestDb;
beforeAll(async () => void (db = await startPg()));
afterAll(() => db.stop());

const APPLE = "https://web.push.apple.com/abc";
const FCM = "https://fcm.googleapis.com/fcm/send/xyz";
const subscribe = (uid: string, endpoint: string) => db.as(uid, async (c) => {
  await c.query("insert into push_subscriptions (endpoint) values ($1)", [endpoint]);
  await c.query("insert into push_settings (time_zone) values ('Asia/Tokyo') on conflict do nothing");
});
const due = async (at: string) => ((await db.asServer("push_claim_due", { p_now: at })) as { endpoint: string }[]).map((r) => r.endpoint);

let a: string, b: string;
beforeEach(async () => {
  await db.pool.query("truncate push_settings, push_subscriptions");
  [a, b] = [await db.addUser("a@example.com"), await db.addUser("b@example.com")];
});

describe("送る時刻", () => {
  it("指定時刻から1日1回だけ送り、翌日また送る", async () => {
    await subscribe(a, APPLE);
    expect(await due("2026-12-30T06:55:00+09:00")).toEqual([]);
    expect(await due("2026-12-30T07:00:00+09:00")).toEqual([APPLE]);
    expect(await due("2026-12-30T07:05:00+09:00")).toEqual([]);
    expect(await due("2026-12-31T07:05:00+09:00")).toEqual([APPLE]);
  });
  it("大きく遅れた分は送らず、時刻は利用者の時間帯で数える", async () => {
    await subscribe(a, APPLE);
    expect(await due("2026-12-30T12:00:00+09:00")).toEqual([]);
    await db.as(a, (c) => c.query("update push_settings set send_minute = 1435, time_zone = 'America/New_York'"));
    expect(await due("2026-12-31T04:55:00Z")).toEqual([APPLE]);
  });
  it("夜の通知は朝と別に1日1回送り、設定していなければ送らない", async () => {
    await subscribe(a, APPLE);
    expect(await due("2026-12-30T07:00:00+09:00")).toEqual([APPLE]);
    expect(await due("2026-12-30T22:00:00+09:00")).toEqual([]);
    await db.as(a, (c) => c.query("update push_settings set night_minute = 1320"));
    expect(await due("2026-12-30T21:55:00+09:00")).toEqual([]);
    expect(await due("2026-12-30T22:00:00+09:00")).toEqual([APPLE]);
    expect(await due("2026-12-30T22:05:00+09:00")).toEqual([]);
    expect(await due("2026-12-31T07:00:00+09:00")).toEqual([APPLE]);
    expect(await due("2026-12-31T22:00:00+09:00")).toEqual([APPLE]);
    await expect(db.as(a, (c) => c.query("update push_settings set last_night_on = null"))).rejects.toThrow("permission denied");
  });
  it("端末がなければ送信済みにしない", async () => {
    await db.as(a, (c) => c.query("insert into push_settings (send_minute) values (420)"));
    expect(await due("2026-12-30T07:00:00+09:00")).toEqual([]);
    await subscribe(a, APPLE);
    expect(await due("2026-12-30T07:05:00+09:00")).toEqual([APPLE]);
  });
});

describe("権限", () => {
  it("他人の宛先と設定は見えず、消せず、なりすませない", async () => {
    await subscribe(a, APPLE);
    await db.as(b, async (c) => {
      expect((await c.query("select * from push_subscriptions")).rowCount).toBe(0);
      expect((await c.query("select * from push_settings")).rowCount).toBe(0);
      expect((await c.query("delete from push_subscriptions")).rowCount).toBe(0);
    });
    await expect(db.as(b, (c) => c.query("insert into push_subscriptions (user_id, endpoint) values ($1, $2)", [a, FCM]))).rejects.toThrow("permission denied");
    await expect(db.as(null, (c) => c.query("select * from push_subscriptions"))).rejects.toThrow("permission denied");
  });
  it("署名鍵とサーバー用の関数は、利用者からも未ログインからも触れない", async () => {
    for (const uid of [a, null])
      for (const q of ["select push_config()", "select push_save_vapid('{}')", "select push_claim_due()", `select push_endpoints('${a}')`, "select push_forget('x')", "select * from flow_memo_private.push_config", "select flow_memo_private.push_tick()"])
        await expect(db.as(uid, (c) => c.query(q))).rejects.toThrow("permission denied");
  });
  it("配信サービス以外の宛先、不正な時刻と時間帯は登録できない", async () => {
    for (const u of ["https://evil.example/", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/", "https://fcm.googleapis.com@evil.example/", "https://evilpush.apple.com/"])
      await expect(db.as(a, (c) => c.query("insert into push_subscriptions (endpoint) values ($1)", [u]))).rejects.toThrow("check constraint");
    await expect(db.as(a, (c) => c.query("insert into push_settings (send_minute) values (421)"))).rejects.toThrow("check constraint");
    await expect(db.as(a, (c) => c.query("insert into push_settings (time_zone) values ('Mars/Base')"))).rejects.toThrow("time zone");
  });
});

describe("送信する関数", () => {
  const sent: { url: string; auth: string }[] = [];
  const status: Record<string, number> = {};
  const call = (action: string, headers: Record<string, string> = {}) =>
    handle(new Request("http://x", { method: "POST", headers, body: JSON.stringify({ action }) }), {
      url: "https://p.supabase.co", serviceKey: "s", anonKey: "k",
      fetch: (async (u: string, init: RequestInit) => {
        const h = new Headers(init.headers);
        const fn = /\/rpc\/(\w+)$/.exec(u)?.[1];
        if (fn) return Response.json((await db.asServer(fn, JSON.parse(String(init.body)))) ?? null);
        if (u.endsWith("/auth/v1/user")) return h.get("authorization") === "Bearer A" ? Response.json({ id: a }) : new Response("{}", { status: 401 });
        sent.push({ url: u, auth: h.get("authorization")! });
        return new Response(null, { status: status[u] ?? 201 });
      }) as typeof fetch,
    });
  beforeEach(() => void sent.splice(0));

  it("合言葉やログインがなければ断る", async () => {
    await subscribe(a, APPLE);
    expect((await call("daily")).status).toBe(401);
    expect((await call("daily", { "x-cron-token": "wrong" })).status).toBe(401);
    expect((await call("test")).status).toBe(401);
    expect((await call("key", { authorization: "Bearer B" })).status).toBe(401);
    expect((await call("other")).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("鍵は同時に呼ばれても1組だけで、署名は公開鍵で確かめられる", async () => {
    const auth = { authorization: "Bearer A" };
    const keys = await Promise.all([1, 2, 3].map(async () => (await (await call("key", auth)).json()).publicKey as string));
    expect(new Set(keys).size).toBe(1);
    await subscribe(a, APPLE);
    await subscribe(b, FCM);
    expect(await (await call("test", auth)).json()).toEqual({ sent: 1 });
    expect(sent.map((s) => s.url)).toEqual([APPLE]); // 本人の端末だけ
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(sent[0]!.auth)!;
    expect(k).toBe(keys[0]);
    const [h, p, s] = t!.split(".");
    const pub = await crypto.subtle.importKey("raw", Buffer.from(k!, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(s!, "base64url"), Buffer.from(`${h}.${p}`))).toBe(true);
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
    expect(claims).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://p.supabase.co" });
    expect(claims.exp - Date.now() / 1000).toBeLessThan(86400);
  });

  it("無効になった宛先は消し、一時的な失敗では残す", async () => {
    await subscribe(a, APPLE);
    await subscribe(a, FCM);
    status[APPLE] = 410;
    status[FCM] = 500;
    expect(await (await call("test", { authorization: "Bearer A" })).json()).toEqual({ sent: 0 });
    expect((await db.pool.query("select endpoint from push_subscriptions")).rows).toEqual([{ endpoint: FCM }]);
  });
});
