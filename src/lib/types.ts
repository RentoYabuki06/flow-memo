export type Quote = { id: string; text: string };

/** 端末と同期先で共有する、メモの内容。 */
export type MemoContent = {
  body: string;
  quotes: Quote[];
  attachmentIds: string[];
};

export type MemoState = MemoContent & {
  createdAt: number;
  updatedAt: number;
  pinnedAt: number | null;
  trashedAt: number | null;
  /** 完全削除の印。本文は消し、古い端末からの復活を防ぐために行だけ残す。 */
  purgedAt: number | null;
};

export type Memo = MemoState & { id: string };

export type VersionReason = "edit" | "conflict" | "restore" | "backup";

export type MemoVersion = MemoContent & {
  id: string;
  memoId: string;
  savedAt: number;
  reason: VersionReason;
};

export type AttachmentMeta = {
  id: string;
  memoId: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  createdAt: number;
};

/** blob が null なら、まだこの端末にダウンロードされていない。 */
export type Attachment = AttachmentMeta & { blob: Blob | null; uploaded: 0 | 1 };

/** 保存前の画像。本文の自動保存のたびに画像まで書き直さないよう、下書きとは別に置く。 */
export type DraftImage = AttachmentMeta & { blob: Blob; draftKey: string };

export type Draft = {
  /** "new"、"edit:<メモID>"、または別画面の書きかけを退避した "kept:<ID>" */
  key: string;
  /** 新規のときは、保存後のメモID。先に決めておくことで二重保存しても1件になる。 */
  memoId: string;
  body: string;
  quotes: Quote[];
  /** 保存済みの添付と、保存前の画像（DraftImage）のID */
  attachmentIds: string[];
  /** 編集を始めた時点の本文。別の端末やタブでの変更を検出する。 */
  baseBody: string | null;
  updatedAt: number;
};

export type TagPin = { key: string; path: string; pinned: boolean; updatedAt: number };

/** 最後に確認した同期先の状態。 */
export type Shadow = { id: string; rev: number; state: MemoState };

export type OutboxOp =
  | {
      seq?: number;
      opId: string;
      kind: "memo";
      memoId: string;
      state: MemoState;
      attachments: AttachmentMeta[];
      versions: MemoVersion[];
      createdAt: number;
    }
  | { seq?: number; opId: string; kind: "tagPin"; memoId: string; pin: TagPin; createdAt: number };

export type Conflict = {
  id: string;
  memoId: string;
  kind: "content" | "trashed" | "purged";
  local: MemoContent;
  remote: MemoContent;
  createdAt: number;
};

export type Filter = {
  text: string;
  tags: string[];
  notTags: string[];
  from: string;
  to: string;
  image: "" | "yes" | "no";
  untagged: boolean;
};
