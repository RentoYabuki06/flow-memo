import Dexie from "dexie";
import { dbName, MemoDB } from "./db";
import { DEFAULT_TZ } from "./dates";
import { MemoIndex } from "./store";
import { contentOf, mergeStates, sameContent, sameState } from "./sync/merge";
import { cleanTagPath, excerpt, isValidTagPath, renameTagInText, tagKey } from "./text";
import type {
  Attachment, AttachmentMeta, Conflict, Draft, DraftImage, Memo, MemoState, MemoVersion, OutboxOp, Quote, TagPin,
} from "./types";

export const newId = () => crypto.randomUUID();

export function stateOf(m: MemoState): MemoState {
  const { body, quotes, attachmentIds, createdAt, updatedAt, pinnedAt, trashedAt, purgedAt } = m;
  return { body, quotes, attachmentIds, createdAt, updatedAt, pinnedAt, trashedAt, purgedAt };
}

export function metaOf(a: AttachmentMeta): AttachmentMeta {
  const { id, memoId, mime, size, width, height, createdAt } = a;
  return { id, memoId, mime, size, width, height, createdAt };
}

export function canSave(body: string, attachmentIds: string[]): boolean {
  return attachmentIds.length > 0 || /[^\s\u200b\ufeff]/u.test(body);
}

export function emptyDraft(key = "new"): Draft {
  return { key, memoId: newId(), body: "", quotes: [], attachmentIds: [], baseBody: null, updatedAt: 0 };
}

export function quoteFrom(m: Memo): Quote {
  return { id: m.id, text: excerpt(m.body) || "（画像）" };
}

export type RemoteMemo = { id: string; rev: number; state: MemoState; attachments: AttachmentMeta[] };

/**
 * 端末DBへの読み書きをまとめる。
 * 本文の変更と同期待ち操作は必ず同じトランザクションで記録し、成功してから画面を更新する。
 */
export class Repo {
  readonly db: MemoDB;
  readonly index = new MemoIndex(DEFAULT_TZ);
  /** メモ以外（競合・同期待ち・設定など）の変更通知 */
  auxVersion = 0;
  private auxListeners = new Set<() => void>();
  private channel: BroadcastChannel | null = null;
  onLocalChange: () => void = () => {};

  constructor(readonly uid: string | null, name = dbName(uid)) {
    this.db = new MemoDB(name);
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel(name);
      this.channel.onmessage = (e: MessageEvent<{ ids: string[] }>) => void this.reload(e.data.ids, false);
    }
  }

  async open() {
    await this.db.open();
    const tz = await this.getSetting<string>("timeZone", DEFAULT_TZ);
    this.index.setTimeZone(tz);
    this.index.put(await this.db.memos.toArray());
  }

  close() {
    this.channel?.close();
    this.db.close();
  }

  subscribeAux = (fn: () => void) => {
    this.auxListeners.add(fn);
    return () => void this.auxListeners.delete(fn);
  };
  getAuxVersion = () => this.auxVersion;

  private touchAux() {
    this.auxVersion++;
    this.auxListeners.forEach((fn) => fn());
  }

  /** 確定した変更を画面と他のタブに伝える。 */
  async reload(ids: string[], broadcast = true) {
    if (broadcast) this.channel?.postMessage({ ids });
    if (ids.length) this.index.put((await this.db.memos.bulkGet(ids)).filter((m): m is Memo => !!m));
    this.touchAux();
  }

  private async changed(ids: string[]) {
    await this.reload(ids);
    this.onLocalChange();
  }

  private tx<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.transaction("rw", this.db.tables, fn);
  }

  // ---- 設定 ----

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.kv.get(key);
    return row ? (row.value as T) : fallback;
  }

  async setSetting(key: string, value: unknown) {
    await this.db.kv.put({ key, value });
    if (key === "timeZone") this.index.setTimeZone(value as string);
    await this.reload([]);
  }

  // ---- 書き込みの共通部分 ----

  private async write(memo: Memo, versions: MemoVersion[] = [], allAttachments = false) {
    await this.db.memos.put(memo);
    if (versions.length) await this.db.versions.bulkPut(versions);
    if (!this.uid) return;
    const metas = allAttachments
      ? await this.db.attachments.where("memoId").equals(memo.id).toArray()
      : (await this.db.attachments.bulkGet(memo.attachmentIds)).filter((a): a is Attachment => !!a);
    await this.db.outbox.add({
      opId: newId(), kind: "memo", memoId: memo.id, state: stateOf(memo), attachments: metas.map(metaOf), versions, createdAt: Date.now(),
    });
  }

  private async mustGet(id: string): Promise<Memo> {
    const m = await this.db.memos.get(id);
    if (!m || m.purgedAt) throw new Error("このメモは完全に削除されています。");
    return m;
  }

  private version(m: Memo, reason: MemoVersion["reason"], savedAt = m.updatedAt): MemoVersion {
    return { id: newId(), memoId: m.id, savedAt, reason, ...contentOf(m) };
  }

  // ---- 下書き ----

  async loadDraft(key: string): Promise<Draft | null> {
    const d = (await this.db.drafts.get(key)) ?? null;
    if (d?.key === "new" && (await this.db.memos.get(d.memoId))) return null;
    return d;
  }

  /**
   * lastSeen は、この画面が最後に読み書きした下書きの更新時刻。
   * 別の画面が同じ下書きを書き換えていたら、上書きせずに退避する。
   */
  async saveDraft(draft: Draft, lastSeen: number): Promise<Draft> {
    return this.tx(async () => {
      let d = { ...draft, updatedAt: Math.max(Date.now(), lastSeen + 1) };
      const stored = await this.db.drafts.get(d.key);
      if (d.key === "new") {
        const other = stored && stored.updatedAt !== lastSeen && stored.body !== d.body && canSave(stored.body, stored.attachmentIds);
        if (other) {
          const key = `kept:${newId()}`;
          await this.db.drafts.put({ ...stored, key, memoId: newId() });
          for (const id of stored.attachmentIds.filter((x) => !d.attachmentIds.includes(x))) await this.db.draftImages.update(id, { draftKey: key });
        }
        // 同じ下書きが別の画面で保存済みなら、続きは別のメモとして扱う
        if (await this.db.memos.get(d.memoId)) d = { ...d, memoId: newId() };
      }
      await this.db.drafts.put(d);
      return d;
    });
  }

  async addDraftImage(img: DraftImage) {
    await this.db.draftImages.put(img);
  }

  async discardDraft(key: string) {
    await this.tx(async () => {
      await this.db.drafts.delete(key);
      await this.db.draftImages.where("draftKey").equals(key).delete();
    });
    this.touchAux();
  }

  keptDrafts(): Promise<Draft[]> {
    return this.db.drafts.where("key").startsWith("kept:").toArray();
  }

  /** 下書きの画像を確定した添付に移す。 */
  private async adoptImages(d: Draft, memoId: string) {
    for (const id of d.attachmentIds) {
      const img = await this.db.draftImages.get(id);
      if (img) await this.db.attachments.put({ ...metaOf(img), memoId, blob: img.blob, uploaded: 0 });
    }
    await this.db.draftImages.where("draftKey").equals(d.key).delete();
  }

  // ---- メモ ----

  async saveNew(d: Draft, now = Date.now()): Promise<string> {
    if (!canSave(d.body, d.attachmentIds)) throw new Error("本文が空です。");
    const id = await this.tx(async () => {
      let memoId = d.memoId;
      const existing = await this.db.memos.get(memoId);
      if (existing) {
        if (existing.body === d.body) {
          await this.db.drafts.delete(d.key);
          return memoId;
        }
        memoId = newId();
      }
      await this.adoptImages(d, memoId);
      await this.write({
        id: memoId, body: d.body, quotes: d.quotes, attachmentIds: d.attachmentIds, createdAt: now, updatedAt: now, pinnedAt: null, trashedAt: null, purgedAt: null,
      });
      await this.db.drafts.delete(d.key);
      return memoId;
    });
    await this.changed([id]);
    return id;
  }

  /** 戻り値が true なら、編集中に別の場所で変更されていた（その内容は編集履歴に残る）。 */
  async saveEdit(d: Draft): Promise<boolean> {
    if (!canSave(d.body, d.attachmentIds)) throw new Error("本文が空です。");
    const target = await this.db.memos.get(d.memoId);
    if (!target || target.purgedAt) {
      // 編集中に完全削除されていたら、書いた内容を新しいメモとして残す
      await this.saveNew({ ...d, memoId: newId() });
      return true;
    }
    const diverged = await this.tx(async () => {
      const cur = await this.mustGet(d.memoId);
      const changedElsewhere = d.baseBody !== null && cur.body !== d.baseBody && cur.body !== d.body;
      await this.adoptImages(d, cur.id);
      const next = { ...cur, body: d.body, quotes: d.quotes, attachmentIds: d.attachmentIds, updatedAt: Date.now() };
      if (!sameContent(cur, next)) await this.write(next, [this.version(cur, changedElsewhere ? "conflict" : "edit")]);
      await this.db.drafts.delete(d.key);
      return changedElsewhere;
    });
    await this.changed([d.memoId]);
    return diverged;
  }

  private async patch(ids: string[], fn: (m: Memo) => Partial<Memo>) {
    await this.tx(async () => {
      for (const id of ids) {
        const m = await this.mustGet(id);
        await this.write({ ...m, ...fn(m) });
      }
    });
    await this.changed(ids);
  }

  setPinned(id: string, on: boolean) {
    return this.patch([id], () => ({ pinnedAt: on ? Date.now() : null }));
  }
  trash(id: string) {
    return this.patch([id], () => ({ trashedAt: Date.now() }));
  }
  restore(id: string) {
    return this.patch([id], () => ({ trashedAt: null }));
  }

  async purge(ids: string[]) {
    await this.tx(async () => {
      for (const id of ids) {
        const m = await this.mustGet(id);
        // 本文を含む未送信の操作も消し、削除の印だけを送る
        await this.db.outbox.where("memoId").equals(id).delete();
        await this.forget(id);
        await this.db.drafts.delete(`edit:${id}`);
        await this.db.draftImages.where("draftKey").equals(`edit:${id}`).delete();
        await this.write({ ...m, body: "", quotes: [], attachmentIds: [], pinnedAt: null, trashedAt: m.trashedAt ?? Date.now(), purgedAt: Date.now() });
      }
    });
    await this.changed(ids);
  }

  /** 完全削除にともない、この端末に残る関連データを消す。keep は競合の解決まで残す画像。 */
  private async forget(id: string, keep: string[] = []) {
    await this.db.versions.where("memoId").equals(id).delete();
    await this.db.attachments.where("memoId").equals(id).filter((a) => !keep.includes(a.id)).delete();
    await this.db.conflicts.where("memoId").equals(id).delete();
  }

  /** 編集中のメモが別の端末で完全削除されたら、書きかけを新しい下書きとして退避する。 */
  private async rescueDraft(id: string) {
    const d = await this.db.drafts.get(`edit:${id}`);
    if (!d) return;
    const images = await this.db.draftImages.where("draftKey").equals(d.key).primaryKeys();
    const key = `kept:${newId()}`;
    await this.db.drafts.delete(d.key);
    await this.db.drafts.put({ ...d, key, memoId: newId(), baseBody: null, attachmentIds: d.attachmentIds.filter((x) => images.includes(x)) });
    for (const x of images) await this.db.draftImages.update(x, { draftKey: key });
  }

  async versions(memoId: string): Promise<MemoVersion[]> {
    const list = await this.db.versions.where("memoId").equals(memoId).toArray();
    return list.sort((a, b) => b.savedAt - a.savedAt);
  }

  async restoreVersion(v: MemoVersion) {
    await this.tx(async () => {
      const cur = await this.mustGet(v.memoId);
      if (sameContent(cur, v)) return;
      await this.write({ ...cur, ...contentOf(v), updatedAt: Date.now() }, [this.version(cur, "restore")]);
    });
    await this.changed([v.memoId]);
  }

  // ---- タグ ----

  async renameTag(from: string, to: string): Promise<number> {
    if (!isValidTagPath(to)) throw new Error("タグ名には空白や記号（# など）を使えません。");
    const key = tagKey(from);
    const target = cleanTagPath(to);
    // ゴミ箱のメモも変える。復元したときに古い名前が戻らないようにするため
    const ids = [...this.index.active(), ...this.index.trashed()].filter((m) => m.tagKeys.has(key)).map((m) => m.id);
    await this.tx(async () => {
      for (const id of ids) {
        const m = await this.mustGet(id);
        const body = renameTagInText(m.body, from, target);
        if (body !== m.body) await this.write({ ...m, body, updatedAt: Date.now() }, [this.version(m, "edit")]);
      }
      const pins = (await this.db.tagPins.toArray()).filter((p) => p.pinned && (p.key === key || p.key.startsWith(`${key}/`)));
      for (const p of pins) await this.writePin({ ...p, pinned: false, updatedAt: Date.now() });
      for (const p of pins) {
        const path = [target, ...p.path.split("/").slice(key.split("/").length)].join("/");
        await this.writePin({ key: tagKey(path), path, pinned: true, updatedAt: Date.now() + 1 });
      }
    });
    await this.changed(ids);
    return ids.length;
  }

  private async writePin(pin: TagPin) {
    await this.db.tagPins.put(pin);
    if (this.uid) await this.db.outbox.add({ opId: newId(), kind: "tagPin", memoId: `tag:${pin.key}`, pin, createdAt: Date.now() });
  }

  async setTagPinned(path: string, pinned: boolean) {
    await this.tx(() => this.writePin({ key: tagKey(path), path, pinned, updatedAt: Date.now() }));
    await this.changed([]);
  }

  async pinnedTags(): Promise<TagPin[]> {
    return (await this.db.tagPins.toArray()).filter((p) => p.pinned).sort((a, b) => a.key.localeCompare(b.key, "ja"));
  }

  // ---- 同期 ----

  pendingCount(): Promise<number> {
    return this.db.outbox.count();
  }

  async pendingMemoIds(): Promise<Set<string>> {
    return new Set((await this.db.outbox.orderBy("memoId").uniqueKeys()) as string[]);
  }

  async nextOps(limit: number, skip: Set<string>): Promise<OutboxOp[]> {
    const out: OutboxOp[] = [];
    const seen = new Set(skip);
    // 同じメモの操作は順番どおりに1つずつ送る
    await this.db.outbox.orderBy("seq").until(() => out.length >= limit).each((op) => {
      if (seen.has(op.memoId)) return;
      seen.add(op.memoId);
      out.push(op);
    });
    return out;
  }

  async baseRev(memoId: string): Promise<number> {
    return (await this.db.shadows.get(memoId))?.rev ?? 0;
  }

  async acknowledge(op: OutboxOp, rev: number) {
    await this.tx(async () => {
      if (op.kind === "memo") await this.db.shadows.put({ id: op.memoId, rev, state: op.state });
      await this.db.outbox.delete(op.seq!);
    });
    await this.reload([]);
  }

  /** 同期先の状態を取り込む。未送信の変更があれば3方向マージし、負けた本文を競合と履歴に残す。 */
  async applyRemote(remotes: RemoteMemo[], versions: MemoVersion[] = [], pins: TagPin[] = [], cursor?: number) {
    const ids: string[] = [];
    await this.tx(async () => {
      for (const r of remotes) if (await this.applyOne(r)) ids.push(r.id);
      for (const v of versions) {
        const m = await this.db.memos.get(v.memoId);
        if (!m?.purgedAt) await this.db.versions.put(v);
      }
      for (const p of pins) {
        const cur = await this.db.tagPins.get(p.key);
        if (!cur || cur.updatedAt <= p.updatedAt) await this.db.tagPins.put(p);
      }
      if (cursor !== undefined) await this.db.kv.put({ key: "syncCursor", value: cursor });
    });
    if (ids.length || versions.length || pins.length) await this.reload(ids);
  }

  private async applyOne(r: RemoteMemo): Promise<boolean> {
    const shadow = await this.db.shadows.get(r.id);
    if (shadow && r.rev <= shadow.rev) return false;
    const local = await this.db.memos.get(r.id);
    const pending = (await this.db.outbox.where("memoId").equals(r.id).toArray()).filter((o) => o.kind === "memo");

    if (r.state.purgedAt === null) {
      for (const a of r.attachments) {
        const cur = await this.db.attachments.get(a.id);
        await this.db.attachments.put({ ...a, blob: cur?.blob ?? null, uploaded: 1 });
      }
    }
    await this.db.shadows.put({ id: r.id, rev: r.rev, state: r.state });

    if (!local || !pending.length) {
      if (r.state.purgedAt) {
        await this.rescueDraft(r.id);
        await this.forget(r.id);
      }
      await this.db.memos.put({ id: r.id, ...r.state });
      return true;
    }

    const { state, conflict } = mergeStates(shadow?.state ?? null, stateOf(local), r.state);
    const carried = pending.flatMap((o) => o.versions);
    await this.db.outbox.bulkDelete(pending.map((o) => o.seq!));
    if (state.purgedAt) {
      if (r.state.purgedAt) await this.rescueDraft(r.id);
      await this.forget(r.id, conflict === "purged" ? local.attachmentIds : []);
    }
    if (conflict) {
      const c: Conflict = { id: newId(), memoId: r.id, kind: conflict, local: contentOf(local), remote: contentOf(r.state), createdAt: Date.now() };
      await this.db.conflicts.put(c);
      if (conflict === "content") carried.push(this.version(local, "conflict"));
    }
    const merged: Memo = { id: r.id, ...state };
    if (!state.purgedAt && (carried.length || !sameState(state, r.state))) await this.write(merged, carried, true);
    else if (state.purgedAt && !r.state.purgedAt) await this.write(merged);
    else await this.db.memos.put(merged);
    return true;
  }

  conflicts(): Promise<Conflict[]> {
    return this.db.conflicts.toArray();
  }

  /** keep: この端末の本文 / 同期先の本文 / 両方（この端末の本文を別のメモにする） */
  async resolveConflict(c: Conflict, keep: "local" | "remote" | "both") {
    const ids = [c.memoId];
    await this.tx(async () => {
      const cur = await this.db.memos.get(c.memoId);
      if (keep === "local" && cur && !cur.purgedAt) {
        const next = { ...cur, ...c.local, trashedAt: null, updatedAt: Date.now() };
        if (!sameState(cur, next)) await this.write(next, sameContent(cur, next) ? [] : [this.version(cur, "conflict")]);
      } else if (keep === "remote" && cur && !cur.purgedAt && c.kind === "trashed") {
        await this.write({ ...cur, trashedAt: null });
      } else if (keep === "both" || (keep === "local" && (!cur || cur.purgedAt))) {
        const now = Date.now();
        const id = newId();
        const attachmentIds: string[] = [];
        for (const a of (await this.db.attachments.bulkGet(c.local.attachmentIds)).filter((x): x is Attachment => !!x?.blob)) {
          const copy = { ...a, id: newId(), memoId: id, uploaded: 0 as const };
          await this.db.attachments.put(copy);
          attachmentIds.push(copy.id);
        }
        await this.write({ id, ...c.local, attachmentIds, createdAt: now, updatedAt: now, pinnedAt: null, trashedAt: null, purgedAt: null });
        ids.push(id);
      }
      await this.dropConflict(c);
    });
    await this.changed(ids);
  }

  private async dropConflict(c: Conflict) {
    await this.db.conflicts.delete(c.id);
    const cur = await this.db.memos.get(c.memoId);
    if (cur?.purgedAt) await this.db.attachments.where("memoId").equals(c.memoId).delete();
  }

  async dismissConflict(c: Conflict) {
    await this.tx(() => this.dropConflict(c));
    await this.reload([]);
  }

  // ---- 添付 ----

  attachment(id: string): Promise<Attachment | undefined> {
    return this.db.attachments.get(id);
  }

  async setBlob(id: string, blob: Blob) {
    await this.db.attachments.update(id, { blob });
    this.touchAux();
  }

  // ---- 取り込み（バックアップ・端末データ） ----

  /**
   * 同じIDのメモは増やさない。内容が違うときは今のメモを変えず、取り込んだ本文を編集履歴に加える。
   * 完全削除済みのメモは、本人が明示して取り込んだときだけ戻る。
   */
  async importData(data: ImportData): Promise<ImportResult> {
    const plan = this.planImport(data);
    const group = <T extends { memoId: string }>(list: T[]) => {
      const m = new Map<string, T[]>();
      for (const x of list) m.set(x.memoId, [...(m.get(x.memoId) ?? []), x]);
      return m;
    };
    const versions = group(data.versions);
    const files = group(data.attachments);
    const known = new Set(data.memos.map((m) => m.id));
    const ids: string[] = [];
    // 引用元が先に届くよう、古い順に記録する
    const memos = [...data.memos].filter((m) => !m.purgedAt).sort((a, b) => a.createdAt - b.createdAt);
    for (let i = 0; i < memos.length; i += 200) {
      const chunk = memos.slice(i, i + 200);
      await this.tx(async () => {
        for (const raw of chunk) {
          const cur = await this.db.memos.get(raw.id);
          const quotes: Quote[] = [];
          for (const q of raw.quotes) quotes.push(known.has(q.id) || (q.id && (await this.db.memos.get(q.id))) ? q : { id: "", text: q.text });
          const memo = { ...raw, quotes };
          const mine = files.get(raw.id) ?? [];
          for (const f of mine) {
            const have = await this.db.attachments.get(f.id);
            if (!have?.blob) await this.db.attachments.put({ ...f, uploaded: have?.uploaded ?? 0 });
          }
          const vs = versions.get(raw.id) ?? [];
          const missing: MemoVersion[] = [];
          for (const v of vs) if (!(await this.db.versions.get(v.id))) missing.push(v);
          if (!cur || cur.purgedAt) {
            await this.write({ id: memo.id, ...stateOf(memo), purgedAt: null }, missing, true);
            ids.push(memo.id);
          } else if (!sameContent(cur, memo)) {
            const all = await this.db.versions.where("memoId").equals(cur.id).toArray();
            const dup = [...all, ...missing].some((v) => sameContent(v, memo));
            if (!dup) missing.push(this.version(memo, "backup"));
            if (missing.length) await this.write(cur, missing, true);
          } else if (missing.length) await this.write(cur, missing, true);
        }
      });
    }
    await this.tx(async () => {
      for (const p of data.tagPins) if (p.pinned && !(await this.db.tagPins.get(p.key))) await this.writePin(p);
    });
    await this.changed(ids);
    return plan;
  }

  planImport(data: Pick<ImportData, "memos">): ImportResult {
    const r = { added: 0, same: 0, different: 0 };
    for (const m of data.memos) {
      if (m.purgedAt) continue;
      const cur = this.index.get(m.id);
      if (!cur) r.added++;
      else if (cur.body === m.body && cur.attachmentIds.join() === m.attachmentIds.join()) r.same++;
      else r.different++;
    }
    return r;
  }

  async exportData(): Promise<ImportData> {
    return this.db.transaction("r", [this.db.memos, this.db.versions, this.db.attachments, this.db.tagPins], async () => ({
      memos: (await this.db.memos.toArray()).filter((m) => !m.purgedAt),
      versions: await this.db.versions.toArray(),
      attachments: await this.db.attachments.toArray(),
      tagPins: (await this.db.tagPins.toArray()).filter((p) => p.pinned),
    }));
  }

  async destroy() {
    this.channel?.close();
    this.db.close();
    await Dexie.delete(this.db.name);
  }
}

export type ImportData = { memos: Memo[]; versions: MemoVersion[]; attachments: Attachment[]; tagPins: TagPin[] };
export type ImportResult = { added: number; same: number; different: number };
