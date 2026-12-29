import { shareSchedule, shareTrial, type Schedule } from "./dailyTheme";
import type { Repo } from "./repo";
import { getSupabase } from "./sync/supabase";

export type PushSupport = "ok" | "install" | "none";

/** iPhone では、ホーム画面に追加したアプリの中でだけ通知を使える。 */
export function pushSupport(): PushSupport {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "ok";
  return /iPhone|iPad/.test(navigator.userAgent) ? "install" : "none";
}

export const DEFAULT_MINUTE = 7 * 60;
export const DEFAULT_NIGHT = 22 * 60;

async function invoke<T>(action: "key" | "test"): Promise<T> {
  const { data, error } = await (await getSupabase()).functions.invoke("daily-theme", { body: { action } });
  if (error) throw error;
  return data as T;
}

async function saveRow(sub: PushSubscription) {
  const { error } = await (await getSupabase()).from("push_subscriptions").upsert({ endpoint: sub.endpoint }, { onConflict: "user_id,endpoint", ignoreDuplicates: true });
  if (error) throw error;
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** 通知の許可は、必ずボタンを押した直後に求める。 */
export async function enablePush(repo: Repo, tz: string): Promise<"on" | "denied"> {
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await invoke<{ publicKey: string }>("key");
  // 前の利用者の宛先を引き継がないよう、毎回新しく作る
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await saveRow(sub);
  const sb = await getSupabase();
  const { error } = await sb.from("push_settings").upsert({ time_zone: tz, night_minute: DEFAULT_NIGHT }, { onConflict: "user_id", ignoreDuplicates: true });
  if (error) throw error;
  await repo.setSetting("pushEndpoint", sub.endpoint);
  return "on";
}

export async function disablePush(repo: Repo) {
  const endpoint = await repo.getSetting("pushEndpoint", "");
  if (!endpoint) return;
  const reg = await navigator.serviceWorker?.getRegistration();
  await (await reg?.pushManager?.getSubscription())?.unsubscribe();
  await repo.setSetting("pushEndpoint", "");
  // 通信できなくても、宛先はすでに無効。次の送信時にサーバー側でも消える
  await (await getSupabase()).from("push_subscriptions").delete().eq("endpoint", endpoint);
}

/** ブラウザーが宛先を作り直していたら、登録し直す。 */
export async function refreshSubscription(repo: Repo) {
  const saved = await repo.getSetting("pushEndpoint", "");
  if (!saved || pushSupport() !== "ok") return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return repo.setSetting("pushEndpoint", "");
  if (sub.endpoint !== saved) {
    await saveRow(sub);
    await repo.setSetting("pushEndpoint", sub.endpoint);
  }
  await loadSchedule(repo.index.tz);
}

export async function loadSchedule(tz: string): Promise<Schedule> {
  const { data, error } = await (await getSupabase()).from("push_settings").select("send_minute,night_minute,time_zone").maybeSingle();
  if (error) throw error;
  const s: Schedule = { morning: data?.send_minute ?? DEFAULT_MINUTE, night: data ? data.night_minute : DEFAULT_NIGHT, tz: data?.time_zone ?? tz };
  await shareSchedule(s);
  return s;
}

export async function saveSchedule(s: Schedule) {
  const { error } = await (await getSupabase()).from("push_settings").upsert({ send_minute: s.morning, night_minute: s.night, time_zone: s.tz }, { onConflict: "user_id" });
  if (error) throw error;
  await shareSchedule(s);
}

export async function sendTest(kind: "morning" | "night") {
  await shareTrial(kind);
  return invoke<{ sent: number }>("test");
}
