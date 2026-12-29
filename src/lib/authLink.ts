/**
 * 確認メールや再設定メールのリンクから戻ってきたときの情報。
 * URL にはログイン用の値が含まれるため、読み取ったらすぐ消し、保存もしない。
 */
export type AuthLink =
  | { kind: "confirmed" }
  | { kind: "expired" }
  | { kind: "recovery"; email: string; accessToken: string; refreshToken: string };

let link: AuthLink | null | undefined;

export function parseAuthHash(hash: string): AuthLink | null {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  if (p.has("error_code") || p.has("error_description")) return { kind: "expired" };
  const accessToken = p.get("access_token");
  const refreshToken = p.get("refresh_token");
  if (!accessToken || !refreshToken) return null;
  if (p.get("type") !== "recovery") return { kind: "confirmed" };
  let email = "";
  try {
    const body = accessToken.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    email = String((JSON.parse(atob(body)) as { email?: string }).email ?? "");
  } catch {
    // 表示用なので、読めなければ空のままにする。正しさは送信時にサーバーが確かめる
  }
  return { kind: "recovery", email, accessToken, refreshToken };
}

/** 画面の切り替えが URL を読む前に呼ぶ。 */
export function takeAuthLink(): AuthLink | null {
  if (link !== undefined) return link;
  link = parseAuthHash(window.location.hash);
  if (link) window.history.replaceState(window.history.state, "", `${window.location.pathname}#/settings`);
  return link;
}

export function clearAuthLink() {
  link = null;
}
