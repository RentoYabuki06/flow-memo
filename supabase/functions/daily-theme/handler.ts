/**
 * 毎日のテーマの通知を送る。
 * - key:   通知の登録に使う公開鍵を返す（ログインが必要）
 * - test:  呼んだ本人の端末にだけ送る（ログインが必要）
 * - daily: 時刻になった人に送る（定期実行の合言葉が必要）
 * Deno と Node のどちらでも動くよう、標準の Web API だけを使う。
 */
type Vapid = { publicKey: string; privateJwk: JsonWebKey };
export type Env = { url: string; serviceKey: string; anonKey: string; fetch?: typeof fetch };

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "access-control-allow-methods": "POST, OPTIONS",
};
const HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const text = (s: string) => new TextEncoder().encode(s);

async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = (await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", text(s))))).map((d) => new Uint8Array(d));
  let diff = 0;
  for (let i = 0; i < x!.length; i++) diff |= x![i]! ^ y![i]!;
  return diff === 0;
}

const ALG = { name: "ECDSA", namedCurve: "P-256" };

async function createVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  return { publicKey: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)), privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}

async function sign(v: Vapid, origin: string, subject: string): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", v.privateJwk, ALG, false, ["sign"]);
  const head = b64url(text(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64url(text(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const http = env.fetch ?? fetch;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "method" });

  const rpc = async <T>(fn: string, args: object = {}): Promise<T> => {
    const r = await http(`${env.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: env.serviceKey, authorization: `Bearer ${env.serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`${fn}: ${r.status}`);
    const s = await r.text();
    return (s ? JSON.parse(s) : null) as T;
  };

  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  const config = await rpc<{ cronToken: string; vapid: Vapid | null }>("push_config");

  let endpoints: { endpoint: string }[] = [];
  if (action === "daily") {
    if (!(await sameSecret(req.headers.get("x-cron-token") ?? "", config.cronToken))) return reply(401, { error: "unauthorized" });
    endpoints = await rpc("push_claim_due");
  } else if (action === "key" || action === "test") {
    const auth = req.headers.get("authorization") ?? "";
    const who = await http(`${env.url}/auth/v1/user`, { headers: { apikey: env.anonKey, authorization: auth } });
    const user = who.ok ? ((await who.json()) as { id?: string }) : {};
    if (!user.id) return reply(401, { error: "unauthorized" });
    if (action === "test") endpoints = await rpc("push_endpoints", { p_user: user.id });
  } else return reply(400, { error: "action" });

  const vapid = config.vapid ?? (await rpc<Vapid>("push_save_vapid", { p_vapid: await createVapid() }));
  if (action === "key") return reply(200, { publicKey: vapid.publicKey });

  let sent = 0;
  for (const { endpoint } of endpoints) {
    const { origin, hostname } = new URL(endpoint);
    if (!HOSTS.test(hostname)) continue;
    try {
      const r = await http(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `vapid t=${await sign(vapid, origin, env.url)}, k=${vapid.publicKey}`, ttl: "10800", urgency: "normal" },
      });
      await r.body?.cancel();
      if (r.ok) sent++;
      else if (r.status === 404 || r.status === 410) await rpc("push_forget", { p_endpoint: endpoint });
      else console.error("push failed", hostname, r.status);
    } catch {
      console.error("push failed", hostname);
    }
  }
  return reply(200, { sent });
}
