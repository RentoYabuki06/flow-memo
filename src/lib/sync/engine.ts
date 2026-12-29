import type { RemoteMemo, Repo } from "../repo";
import type { AttachmentMeta, MemoVersion, OutboxOp, TagPin } from "../types";

export type PushResult = { status: "ok"; rev: number } | { status: "conflict"; memo: RemoteMemo };
export type PullPage = { memos: RemoteMemo[]; versions: MemoVersion[]; pins: TagPin[]; next: number; more: boolean };

/** 同期先とのやり取り。Supabase 用の実装とテスト用の実装を差し替えられる。 */
export interface Remote {
  push(ops: { op: OutboxOp; baseRev: number }[]): Promise<PushResult[]>;
  pull(since: number, limit: number): Promise<PullPage>;
  upload(meta: AttachmentMeta, blob: Blob): Promise<void>;
  download(meta: AttachmentMeta): Promise<Blob>;
  removeFiles(memoId: string): Promise<void>;
}

/** 通信の失敗（あとで再送すれば直るもの）と、内容が受け付けられなかった失敗を区別する。 */
export class RemoteError extends Error {
  constructor(message: string, readonly kind: "network" | "auth" | "rejected") {
    super(message);
  }
}

export type SyncStatus = "off" | "idle" | "syncing" | "offline" | "error" | "auth";
export type SyncSnapshot = { status: SyncStatus; message: string; lastSyncedAt: number | null; failed: ReadonlySet<string> };

const BATCH = 50;
const PAGE = 200;

export class SyncEngine {
  snapshot: SyncSnapshot = { status: "idle", message: "", lastSyncedAt: null, failed: new Set() };
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private repo: Repo, private remote: Remote) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getSnapshot = () => this.snapshot;

  private set(patch: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  start() {
    this.repo.onLocalChange = () => this.schedule(600);
    window.addEventListener("online", this.wake);
    window.addEventListener("offline", this.wentOffline);
    document.addEventListener("visibilitychange", this.wake);
    void this.repo.getSetting<number | null>("lastSyncedAt", null).then((lastSyncedAt) => this.set({ lastSyncedAt }));
    void this.sync();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.repo.onLocalChange = () => {};
    if (typeof window === "undefined") return;
    window.removeEventListener("online", this.wake);
    window.removeEventListener("offline", this.wentOffline);
    document.removeEventListener("visibilitychange", this.wake);
  }

  private wake = () => {
    if (document.visibilityState !== "visible") return;
    this.retry = 0;
    void this.sync();
  };
  private wentOffline = () => this.set({ status: "offline", message: "" });

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), ms);
  }

  /** 実行中に呼ばれたら、終わったあとにもう一度だけ回す。 */
  sync(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => (this.running = null));
    return this.running;
  }

  private async loop() {
    do {
      this.again = false;
      await this.once();
    } while (this.again && !this.stopped);
  }

  private async once() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return this.set({ status: "offline", message: "" });
    this.set({ status: "syncing", message: "" });
    try {
      const run = () => this.exchange();
      // 複数のタブが同時に送受信しないようにする
      const failed = typeof navigator !== "undefined" && navigator.locks ? await navigator.locks.request(`sync:${this.repo.db.name}`, run) : await run();
      this.retry = 0;
      const lastSyncedAt = Date.now();
      if (this.stopped) return;
      await this.repo.setSetting("lastSyncedAt", lastSyncedAt);
      this.set(
        failed.size
          ? { status: "error", message: "同期先に受け付けられなかったメモがあります。本文はこの端末に残っています。", failed, lastSyncedAt }
          : { status: "idle", message: "", failed, lastSyncedAt },
      );
    } catch (e) {
      if (this.stopped) return;
      const kind = e instanceof RemoteError ? e.kind : "rejected";
      if (kind === "auth") return this.set({ status: "auth", message: "もう一度ログインすると同期を再開します。" });
      this.set({ status: "error", message: kind === "network" ? "同期先に接続できません。自動で再試行します。" : "同期に失敗しました。" });
      this.schedule(Math.min(5000 * 2 ** this.retry++, 300_000));
    }
  }

  private async exchange(): Promise<Set<string>> {
    // 送信が先。応答だけが失われた操作をここで確定させないと、自分の変更を他端末との競合と取り違える
    const failed = await this.push();
    await this.pull();
    await this.download();
    return failed;
  }

  private async pull() {
    for (let more = true; more && !this.stopped; ) {
      const since = await this.repo.getSetting("syncCursor", 0);
      const page = await this.remote.pull(since, PAGE);
      await this.repo.applyRemote(page.memos, page.versions, page.pins, page.next);
      more = page.more;
    }
  }

  private async push(): Promise<Set<string>> {
    const failed = new Set<string>();
    let size = BATCH;
    while (!this.stopped) {
      const ops = await this.repo.nextOps(size, failed);
      if (!ops.length) return failed;
      const batch = [];
      for (const op of ops) {
        if (op.kind === "memo") await this.uploadFor(op.attachments);
        batch.push({ op, baseRev: op.kind === "memo" ? await this.repo.baseRev(op.memoId) : 0 });
      }
      let results: PushResult[];
      try {
        results = await this.remote.push(batch);
      } catch (e) {
        if (!(e instanceof RemoteError) || e.kind !== "rejected") throw e;
        // まとめて送って拒まれたら1件ずつ送り、問題のあるメモだけを残す
        if (ops.length > 1) size = 1;
        else failed.add(ops[0]!.memoId);
        continue;
      }
      for (const [i, r] of results.entries()) {
        const op = ops[i]!;
        if (r.status === "conflict") {
          await this.repo.applyRemote([r.memo]);
          continue;
        }
        // 削除が確定してから画像を消す。途中で落ちても、再送時にもう一度消す
        if (op.kind === "memo" && op.state.purgedAt) await this.remote.removeFiles(op.memoId);
        await this.repo.acknowledge(op, r.rev);
      }
    }
    return failed;
  }

  private async uploadFor(metas: AttachmentMeta[]) {
    for (const meta of metas) {
      const a = await this.repo.attachment(meta.id);
      if (!a?.blob || a.uploaded) continue;
      await this.remote.upload(meta, a.blob);
      await this.repo.db.attachments.update(a.id, { uploaded: 1 });
    }
  }

  /** オフラインでも見られるよう、画像を先に取り寄せておく。 */
  private async download() {
    const missing = await this.repo.db.attachments.where("uploaded").equals(1).filter((a) => !a.blob).toArray();
    for (const a of missing) {
      if (this.stopped) return;
      try {
        await this.repo.setBlob(a.id, await this.remote.download(a));
      } catch (e) {
        if (e instanceof RemoteError && e.kind !== "rejected") throw e;
      }
    }
  }
}
