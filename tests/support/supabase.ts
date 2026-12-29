/**
 * 検証用の小さな Supabase 互換サーバー。
 * 本番と同じマイグレーションを流した本物の PostgreSQL を使い、RPC と画像の権限は RLS にそのまま判定させる。
 * 起動: node tests/support/supabase.ts [ポート]
 */
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { handle as dailyTheme } from "../../supabase/functions/daily-theme/handler.ts";
import { startPg } from "./pg.ts";

const PORT = Number(process.argv[2] ?? 54399);
const SECRET = randomUUID();
const db = await startPg();
const accounts = new Map<string, { password: string; confirmed: boolean }>();
const mails = new Map<string, { type: string; to: string }>();
const refresh = new Map<string, { id: string; email: string }>();
let down = false;
const pushed: string[] = [];

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("base64url");
function session(user: { id: string; email: string }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const body = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", exp }))}`;
  const token = randomUUID();
  refresh.set(token, user);
  return { access_token: `${body}.${sign(body)}`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: token, user: { ...user, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
}
function userOf(req: IncomingMessage): string | null {
  const [h, p, s] = (req.headers.authorization ?? "").replace("Bearer ", "").split(".");
  if (!s || sign(`${h}.${p}`) !== s) return null;
  return JSON.parse(Buffer.from(p!, "base64url").toString()).sub;
}
class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function handle(req: IncomingMessage, url: URL, body: Buffer): Promise<unknown> {
  const p = url.pathname;
  const json = () => JSON.parse(body.toString() || "{}");
  if (p === "/__test/mail") {
    // 届いたメールのリンクを開いたことにして、戻り先のURLを返す
    const email = url.searchParams.get("email")!;
    const mail = mails.get(email);
    if (!mail) return {};
    mails.delete(email);
    accounts.get(email)!.confirmed = true;
    const s = session({ id: await db.addUser(email), email });
    return { url: `${mail.to}#access_token=${s.access_token}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=${mail.type}` };
  }
  if (p === "/__test/down") return void (down = url.searchParams.get("on") === "1");
  if (p === "/__test/count") return (await db.pool.query("select count(*)::int n from memos m join auth.users u on u.id = m.user_id where u.email = $1 and purged_at is null", [url.searchParams.get("email")])).rows[0];
  if (p === "/__test/pushed") return { endpoints: pushed };
  if (down) throw new HttpError(503, "down", "down");

  const link = (email: string, type: string) => mails.set(email, { type, to: url.searchParams.get("redirect_to") ?? "" });
  if (p === "/auth/v1/signup") {
    const { email, password } = json();
    const known = accounts.get(email);
    if (!known) accounts.set(email, { password, confirmed: false });
    if (!known?.confirmed) link(email, "signup");
    const id = await db.addUser(email);
    return { id, email, aud: "authenticated", role: "authenticated", identities: known?.confirmed ? [] : [{ id, provider: "email" }], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  }
  if (p === "/auth/v1/recover") {
    if (accounts.has(json().email)) link(json().email, "recovery");
    return {};
  }
  if (p === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const { email, password } = json();
    const a = accounts.get(email);
    if (!a || a.password !== password) throw new HttpError(400, "invalid_credentials", "Invalid login credentials");
    if (!a.confirmed) throw new HttpError(400, "email_not_confirmed", "Email not confirmed");
    return session({ id: await db.addUser(email), email });
  }
  if (p === "/auth/v1/token") {
    const user = refresh.get(json().refresh_token);
    if (!user) throw new HttpError(400, "refresh_token_not_found", "Invalid Refresh Token");
    return session(user);
  }
  if (p === "/auth/v1/user") {
    const id = userOf(req);
    if (!id) throw new HttpError(401, "bad_jwt", "invalid JWT");
    const { email } = (await db.pool.query("select email from auth.users where id = $1", [id])).rows[0];
    if (req.method === "PUT") accounts.get(email)!.password = json().password;
    return { id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  }
  if (p === "/auth/v1/logout") return {};

  if (p === "/functions/v1/daily-theme") {
    const env = {
      url: `http://127.0.0.1:${PORT}`, serviceKey: "server", anonKey: "test-key",
      fetch: (async (u: string, init: RequestInit) => {
        const fn = /\/rest\/v1\/rpc\/(\w+)$/.exec(u)?.[1];
        if (fn) return Response.json((await db.asServer(fn, JSON.parse(String(init.body)))) ?? null);
        if (u.startsWith("http://127.0.0.1")) return fetch(u, init);
        pushed.push(u); // 配信サービスには送らず、宛先だけ控える
        return new Response(null, { status: 201 });
      }) as typeof fetch,
    };
    return dailyTheme(new Request(`http://x${p}`, { method: "POST", headers: { authorization: req.headers.authorization ?? "" }, body: new Uint8Array(body) }), env);
  }

  const uid = userOf(req);
  if (p === "/rest/v1/push_settings") {
    if (req.method === "GET") {
      const r = await db.as(uid, (c) => c.query("select send_minute, night_minute, time_zone from push_settings"));
      return new Response(JSON.stringify(r.rows), { headers: { "content-type": "application/json" } });
    }
    const a = json();
    const keep = String(req.headers.prefer).includes("ignore-duplicates");
    await db.as(uid, (c) => c.query(
      `insert into push_settings (send_minute, time_zone, night_minute) values ($1, $2, $3) on conflict (user_id) do ${keep ? "nothing" : "update set send_minute = excluded.send_minute, time_zone = excluded.time_zone, night_minute = excluded.night_minute"}`,
      [a.send_minute ?? 420, a.time_zone, a.night_minute]));
    return {};
  }
  if (p === "/rest/v1/push_subscriptions") {
    if (req.method === "DELETE") await db.as(uid, (c) => c.query("delete from push_subscriptions where endpoint = $1", [url.searchParams.get("endpoint")!.replace(/^eq\./, "")]));
    else await db.as(uid, (c) => c.query("insert into push_subscriptions (endpoint) values ($1) on conflict do nothing", [json().endpoint]));
    return {};
  }
  const rpc = /^\/rest\/v1\/rpc\/(push_ops|pull_changes)$/.exec(p);
  if (rpc) {
    const a = json();
    const [sql, args] = rpc[1] === "push_ops" ? ["select push_ops($1::jsonb) r", [JSON.stringify(a.p_ops)]] : ["select pull_changes($1, $2) r", [a.p_since, a.p_limit]];
    return (await db.as(uid, (c) => c.query(sql as string, args as unknown[]))).rows[0].r;
  }
  if (p === "/storage/v1/object/list/attachments") {
    const { prefix } = json();
    const r = await db.as(uid, (c) => c.query("select id, name from storage.objects where bucket_id = 'attachments' and name like $1", [`${prefix}/%`]));
    return r.rows.map((x) => ({ id: x.id, name: x.name.slice(prefix.length + 1), metadata: {} }));
  }
  if (p === "/storage/v1/object/attachments" && req.method === "DELETE") {
    return (await db.as(uid, (c) => c.query("delete from storage.objects where bucket_id = 'attachments' and name = any($1) returning name", [json().prefixes]))).rows;
  }
  const obj = /^\/storage\/v1\/object\/(?:authenticated\/)?attachments\/(.+)$/.exec(p);
  if (obj) {
    const name = decodeURIComponent(obj[1]!);
    if (req.method === "GET") {
      const r = await db.as(uid, (c) => c.query("select mime, bytes from storage.objects where bucket_id = 'attachments' and name = $1", [name]));
      if (!r.rowCount) throw new HttpError(404, "not_found", "Object not found");
      return new Response(r.rows[0].bytes, { headers: { "content-type": r.rows[0].mime } });
    }
    const form = await new Response(new Uint8Array(body), { headers: { "content-type": req.headers["content-type"]! } }).formData();
    const f = [...form.values()].find((v): v is File => typeof v !== "string")!;
    await db.as(uid, async (c) => c.query(
      "insert into storage.objects (bucket_id, name, mime, bytes) values ('attachments', $1, $2, $3) on conflict (bucket_id, name) do update set mime = excluded.mime, bytes = excluded.bytes",
      [name, f.type, Buffer.from(await f.arrayBuffer())]));
    return { Key: `attachments/${name}` };
  }
  throw new HttpError(404, "not_found", p);
}

const server = createServer(async (req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization", "access-control-allow-methods": "*", "access-control-max-age": "600" };
  if (req.method === "OPTIONS") return void res.writeHead(204, { ...cors, "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*", "access-control-allow-methods": "GET,POST,PUT,DELETE" }).end();
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    const r = await handle(req, new URL(req.url!, "http://x"), Buffer.concat(chunks));
    if (r instanceof Response) return void res.writeHead(200, { ...cors, "content-type": r.headers.get("content-type")! }).end(Buffer.from(await r.arrayBuffer()));
    res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(r ?? {}));
  } catch (e) {
    const err = e as Partial<HttpError> & { message: string };
    const status = err.status ?? (err.code === "42501" ? 403 : 400);
    res.writeHead(status, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ code: err.code, error_code: err.code, message: err.message, statusCode: String(status), error: err.code }));
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`検証用サーバー http://127.0.0.1:${PORT}`));
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => void db.stop().finally(() => process.exit(0)));
