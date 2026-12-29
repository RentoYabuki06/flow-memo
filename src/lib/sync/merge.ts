import type { Conflict, MemoContent, MemoState } from "../types";

export function contentOf(s: MemoContent): MemoContent {
  return { body: s.body, quotes: s.quotes, attachmentIds: s.attachmentIds };
}

export function sameContent(a: MemoContent, b: MemoContent): boolean {
  return (
    a.body === b.body &&
    a.attachmentIds.join() === b.attachmentIds.join() &&
    a.quotes.length === b.quotes.length &&
    a.quotes.every((q, i) => q.id === b.quotes[i]!.id && q.text === b.quotes[i]!.text)
  );
}

export function sameState(a: MemoState, b: MemoState): boolean {
  return (
    sameContent(a, b) &&
    a.createdAt === b.createdAt &&
    a.pinnedAt === b.pinnedAt &&
    a.trashedAt === b.trashedAt &&
    a.purgedAt === b.purgedAt
  );
}

export type Merged = { state: MemoState; conflict: Conflict["kind"] | null };

/**
 * 最後に同期した状態（base）を基準にした3方向マージ。
 * 片方だけが変えた項目はその変更を採る。本文が両方で変わったときは同期先を表に出し、
 * この端末の本文は呼び出し側が競合と編集履歴に残す。どちらの本文も捨てない。
 */
export function mergeStates(base: MemoState | null, local: MemoState, remote: MemoState): Merged {
  const localEdited = !base || !sameContent(local, base);
  const remoteEdited = !base || !sameContent(remote, base);

  if (remote.purgedAt) {
    // 完全削除されたメモは復活させない。ただし、こちらで書き足した内容は競合として残す
    const lost = !local.purgedAt && localEdited && !!base;
    return { state: remote, conflict: lost ? "purged" : null };
  }
  if (local.purgedAt) {
    if (!remoteEdited) return { state: local, conflict: null };
    // 知らないうちに書き足されていた文章を消さず、ゴミ箱に留める
    return { state: { ...remote, trashedAt: remote.trashedAt ?? local.purgedAt }, conflict: "trashed" };
  }

  const same = sameContent(local, remote);
  const clash = !same && localEdited && remoteEdited;
  const content = clash || !localEdited || same ? remote : local;
  const pick = <K extends "pinnedAt" | "trashedAt">(k: K) => (base && local[k] !== base[k] ? local[k] : remote[k]);
  const state: MemoState = {
    ...contentOf(content),
    updatedAt: content.updatedAt,
    createdAt: remote.createdAt,
    pinnedAt: pick("pinnedAt"),
    trashedAt: pick("trashedAt"),
    purgedAt: null,
  };
  if (clash) return { state, conflict: "content" };
  const trashedHere = !!base && !base.trashedAt && !!local.trashedAt && !remote.trashedAt && remoteEdited;
  const trashedThere = !!base && !base.trashedAt && !!remote.trashedAt && !local.trashedAt && localEdited;
  return { state, conflict: trashedHere || trashedThere ? "trashed" : null };
}
