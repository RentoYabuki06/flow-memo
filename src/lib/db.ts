import Dexie, { type EntityTable, type Table } from "dexie";
import type { Attachment, Conflict, Draft, DraftImage, Memo, MemoVersion, OutboxOp, Shadow, TagPin } from "./types";

export type KV = { key: string; value: unknown };

export class MemoDB extends Dexie {
  memos!: EntityTable<Memo, "id">;
  versions!: EntityTable<MemoVersion, "id">;
  attachments!: EntityTable<Attachment, "id">;
  drafts!: EntityTable<Draft, "key">;
  draftImages!: EntityTable<DraftImage, "id">;
  outbox!: Table<OutboxOp, number>;
  shadows!: EntityTable<Shadow, "id">;
  conflicts!: EntityTable<Conflict, "id">;
  tagPins!: EntityTable<TagPin, "key">;
  kv!: EntityTable<KV, "key">;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      memos: "id",
      versions: "id, memoId",
      attachments: "id, memoId, uploaded",
      drafts: "key",
      draftImages: "id, draftKey",
      outbox: "++seq, memoId",
      shadows: "id",
      conflicts: "id, memoId",
      tagPins: "key",
      kv: "key",
    });
  }
}

/** 端末内DBはアカウントごとに別。前の利用者の原稿が次の利用者に見えることはない。 */
export function dbName(uid: string | null): string {
  return uid ? `flow-memo:u:${uid}` : "flow-memo:local";
}
