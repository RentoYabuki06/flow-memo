/**
 * いま使っている保存先。Supabase のセッションとは別に覚えておき、
 * オフラインで認証の更新ができないときも、同じ原稿を開けるようにする。
 */
export type Account = { uid: string; email: string };

const KEY = "flow-memo:account";

export function loadAccount(): Account | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Account | null;
    return v && typeof v.uid === "string" ? { uid: v.uid, email: String(v.email ?? "") } : null;
  } catch {
    return null;
  }
}

export function saveAccount(a: Account | null) {
  if (a) localStorage.setItem(KEY, JSON.stringify(a));
  else localStorage.removeItem(KEY);
}
