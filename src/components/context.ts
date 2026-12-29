"use client";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { Account } from "@/lib/account";
import { dayKey } from "@/lib/dates";
import type { MemoIndex } from "@/lib/store";
import type { Repo } from "@/lib/repo";
import type { SyncEngine, SyncSnapshot } from "@/lib/sync/engine";
import type { Memo } from "@/lib/types";

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

export type AppContext = {
  repo: Repo;
  engine: SyncEngine | null;
  account: Account | null;
  /** 下書きを書き終えてから、使う保存先を切り替える */
  switchAccount: (a: Account | null) => Promise<void>;
  toast: (text: string, action?: Toast["action"]) => void;
  /** 今の画面に重ねて入力欄を開く */
  compose: (quote?: Memo) => void;
  /** テーマを引用として添えて入力欄を開く */
  composeTheme: (text: string) => void;
};

export const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const c = useContext(Ctx);
  if (!c) throw new Error("AppContext がありません");
  return c;
}

/** メモの索引。変更があるたびに再描画する。 */
export function useIndex(): { index: MemoIndex; version: number } {
  const { index } = useApp().repo;
  const version = useSyncExternalStore(index.subscribe, index.getVersion, index.getVersion);
  return { index, version };
}

/** 端末DBから読む値。書き込みがあるたびに読み直す。 */
export function useLive<T>(load: (repo: Repo) => Promise<T>, initial: T, key = ""): T {
  const { repo } = useApp();
  const aux = useSyncExternalStore(repo.subscribeAux, repo.getAuxVersion, repo.getAuxVersion);
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let on = true;
    load(repo).then(
      (v) => on && setValue(v),
      () => {},
    );
    return () => void (on = false);
    // load は呼び出しごとに作り直されるため、読み直しの条件は key で受け取る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, aux, key]);
  return value;
}

const OFF: SyncSnapshot = { status: "off", message: "", lastSyncedAt: null, failed: new Set() };
const noop = () => () => {};

export function useSync(): SyncSnapshot {
  const { engine } = useApp();
  return useSyncExternalStore(engine?.subscribe ?? noop, engine?.getSnapshot ?? (() => OFF), () => OFF);
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", fn);
      return () => m.removeEventListener("change", fn);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useDesktop = () => useMedia("(min-width: 56rem)");

/** 日付が変わったら自動で更新する。 */
export function useToday(): string {
  const { index } = useIndex();
  return useSyncExternalStore(
    (fn) => {
      const t = setInterval(fn, 15_000);
      document.addEventListener("visibilitychange", fn);
      return () => {
        clearInterval(t);
        document.removeEventListener("visibilitychange", fn);
      };
    },
    () => dayKey(Date.now(), index.tz),
    () => "",
  );
}

const urls = new WeakMap<Repo, Map<string, string>>();

/** 添付画像の表示用URL。未ダウンロードなら null。 */
export function useImageUrl(id: string): string | null {
  return useLive(
    async (repo) => {
      const cache = urls.get(repo) ?? new Map<string, string>();
      urls.set(repo, cache);
      const hit = cache.get(id);
      if (hit) return hit;
      const blob = (await repo.db.attachments.get(id))?.blob ?? (await repo.db.draftImages.get(id))?.blob;
      if (!blob) return null;
      const url = cache.get(id) ?? URL.createObjectURL(blob);
      cache.set(id, url);
      return url;
    },
    null as string | null,
    id,
  );
}

/** 保存先の切り替えや更新の前に、書きかけを端末に書き終える。 */
export const flushers = new Set<() => Promise<void>>();
export const flushDrafts = () => Promise.all([...flushers].map((f) => f()));
