import type { SupabaseClient } from "@supabase/supabase-js";
import { checkImage } from "../images";
import type { RemoteMemo } from "../repo";
import type { AttachmentMeta, MemoVersion, TagPin } from "../types";
import { RemoteError, type PullPage, type PushResult, type Remote } from "./engine";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

/** 環境変数が未設定なら同期の機能ごと無効になり、「この端末のみ」で動く。 */
export const syncConfigured = Boolean(url && key);

let client: Promise<SupabaseClient> | null = null;

export function getSupabase(): Promise<SupabaseClient> {
  client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "flow-memo-auth" } }),
  );
  return client;
}

function toRemoteError(e: { message?: string; status?: number | string; statusCode?: number | string; code?: string; name?: string }): RemoteError {
  const status = Number(e.status ?? e.statusCode ?? 0);
  if (status === 401 || e.code === "28000" || e.code === "PGRST301" || e.code === "PGRST303") return new RemoteError("auth", "auth");
  if (!status || status === 408 || status === 429 || status >= 500) return new RemoteError("network", "network");
  return new RemoteError(e.message ?? "rejected", "rejected");
}

type Change = { kind: "memo"; data: RemoteMemo } | { kind: "version"; data: MemoVersion } | { kind: "tagPin"; data: TagPin };

export class SupabaseRemote implements Remote {
  constructor(private sb: SupabaseClient, private uid: string) {}

  /** 別の利用者のセッションで送受信しないよう、毎回確かめる。 */
  private async check() {
    const { data, error } = await this.sb.auth.getSession();
    if (error && (error.name === "AuthRetryableFetchError" || !error.status || error.status >= 500)) throw new RemoteError("network", "network");
    if (data.session?.user.id !== this.uid) throw new RemoteError("auth", "auth");
  }

  private async rpc<T>(fn: string, args: object): Promise<T> {
    await this.check();
    const { data, error, status } = await this.sb.rpc(fn, args);
    if (error) throw toRemoteError({ ...error, status });
    return data as T;
  }

  push(ops: Parameters<Remote["push"]>[0]): Promise<PushResult[]> {
    return this.rpc("push_ops", { p_ops: ops.map(({ op, baseRev }) => ({ ...op, baseRev })) });
  }

  async pull(since: number, limit: number): Promise<PullPage> {
    const r = await this.rpc<{ changes: Change[]; next: number; more: boolean }>("pull_changes", { p_since: since, p_limit: limit });
    return {
      memos: r.changes.flatMap((c) => (c.kind === "memo" ? [c.data] : [])),
      versions: r.changes.flatMap((c) => (c.kind === "version" ? [c.data] : [])),
      pins: r.changes.flatMap((c) => (c.kind === "tagPin" ? [c.data] : [])),
      next: r.next,
      more: r.more,
    };
  }

  private path(a: AttachmentMeta) {
    return `${this.uid}/${a.memoId}/${a.id}`;
  }

  async upload(meta: AttachmentMeta, blob: Blob) {
    await this.check();
    const { error } = await this.sb.storage.from("attachments").upload(this.path(meta), blob, { contentType: meta.mime, upsert: true });
    if (error) throw toRemoteError(error);
  }

  async download(meta: AttachmentMeta): Promise<Blob> {
    await this.check();
    const { data, error } = await this.sb.storage.from("attachments").download(this.path(meta));
    if (error) throw toRemoteError(error);
    try {
      return (await checkImage(data)).blob;
    } catch {
      throw new RemoteError("invalid image", "rejected");
    }
  }

  async removeFiles(memoId: string) {
    await this.check();
    const bucket = this.sb.storage.from("attachments");
    const { data, error } = await bucket.list(`${this.uid}/${memoId}`, { limit: 1000 });
    if (error) throw toRemoteError(error);
    if (!data.length) return;
    const res = await bucket.remove(data.map((f) => `${this.uid}/${memoId}/${f.name}`));
    if (res.error) throw toRemoteError(res.error);
  }
}
