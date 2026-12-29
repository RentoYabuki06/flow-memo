import { dayKey } from "./dates";
import { applyDelta, type DayStats } from "./stats";
import type { Memo } from "./types";
import { countChars, displayText, extractTags, normalizeForSearch, tagAncestors, tagKey } from "./text";

export type IndexedMemo = Memo & {
  day: string;
  chars: number;
  tags: string[];
  /** 祖先を含む比較用キー */
  tagKeys: Set<string>;
  search: string;
};

export type TagInfo = { key: string; path: string; count: number };

/**
 * 画面が参照するメモの索引。端末DBが正で、ここはその写し。
 * 変更は1件ずつ差し引きするので、入力や保存のたびに全件を集計し直さない。
 */
export class MemoIndex {
  private memos = new Map<string, IndexedMemo>();
  private quotedBy = new Map<string, Set<string>>();
  private tagCounts = new Map<string, TagInfo>();
  private sorted: IndexedMemo[] | null = null;
  readonly days: DayStats = new Map();
  untagged = 0;
  chars = 0;
  version = 0;
  private listeners = new Set<() => void>();

  constructor(public tz: string) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  private index(m: Memo): IndexedMemo {
    const tags = extractTags(m.body);
    return {
      ...m,
      day: dayKey(m.createdAt, this.tz),
      chars: countChars(m.body),
      tags,
      tagKeys: new Set(tags.flatMap((t) => tagAncestors(tagKey(t)))),
      // 書式記号をまたぐ語（「これは**大事**」の「これは大事」）でも見つかるようにする
      search: normalizeForSearch(displayText(m.body)),
    };
  }

  private count(m: IndexedMemo, sign: 1 | -1) {
    if (m.trashedAt || m.purgedAt) return;
    applyDelta(this.days, m.day, sign, sign * m.chars);
    this.chars += sign * m.chars;
    if (!m.tags.length) this.untagged += sign;
    const names = new Map(m.tags.flatMap((t) => tagAncestors(t).map((p) => [tagKey(p), p] as const)));
    for (const [key, path] of names) {
      const info = this.tagCounts.get(key) ?? { key, path, count: 0 };
      const count = info.count + sign;
      if (count <= 0) this.tagCounts.delete(key);
      else this.tagCounts.set(key, { ...info, count });
    }
    for (const q of m.quotes) {
      const set = this.quotedBy.get(q.id) ?? new Set();
      if (sign === 1) set.add(m.id);
      else set.delete(m.id);
      this.quotedBy.set(q.id, set);
    }
  }

  put(list: Memo[]) {
    if (!list.length) return;
    for (const m of list) {
      const old = this.memos.get(m.id);
      if (old) this.count(old, -1);
      const next = this.index(m);
      this.memos.set(m.id, next);
      this.count(next, 1);
    }
    this.sorted = null;
    this.emit();
  }

  /** タイムゾーンの変更時だけ、日付をまとめて割り当て直す。 */
  setTimeZone(tz: string) {
    if (tz === this.tz) return;
    this.tz = tz;
    const all = [...this.memos.values()];
    this.days.clear();
    for (const m of all) {
      const next = { ...m, day: dayKey(m.createdAt, tz) };
      this.memos.set(m.id, next);
      if (!next.trashedAt && !next.purgedAt) applyDelta(this.days, next.day, 1, next.chars);
    }
    this.sorted = null;
    this.emit();
  }

  get(id: string): IndexedMemo | undefined {
    const m = this.memos.get(id);
    return m?.purgedAt ? undefined : m;
  }

  private all(): IndexedMemo[] {
    this.sorted ??= [...this.memos.values()].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    return this.sorted;
  }

  /** 作成日時の新しい順。 */
  active(): IndexedMemo[] {
    return this.all().filter((m) => !m.trashedAt && !m.purgedAt);
  }

  trashed(): IndexedMemo[] {
    return this.all()
      .filter((m) => m.trashedAt && !m.purgedAt)
      .sort((a, b) => b.trashedAt! - a.trashedAt!);
  }

  citing(id: string): IndexedMemo[] {
    return [...(this.quotedBy.get(id) ?? [])]
      .map((x) => this.get(x))
      .filter((m): m is IndexedMemo => !!m && !m.trashedAt)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  tags(): TagInfo[] {
    return [...this.tagCounts.values()].sort((a, b) => a.key.localeCompare(b.key, "ja"));
  }

  tag(key: string): TagInfo | undefined {
    return this.tagCounts.get(key);
  }
}

/** ピン留めを先頭に、それ以外は作成日時の新しい順のまま。 */
export function pinnedFirst(list: IndexedMemo[]): IndexedMemo[] {
  const pinned = list.filter((m) => m.pinnedAt).sort((a, b) => b.pinnedAt! - a.pinnedAt!);
  return pinned.length ? [...pinned, ...list.filter((m) => !m.pinnedAt)] : list;
}
