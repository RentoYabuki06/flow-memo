import type { AsyncZippable, Unzipped } from "fflate";
import { dayKey, formatDateTime } from "./dates";
import { checkImage, IMAGE_EXT, IMAGE_TYPES } from "./images";
import type { ImportData } from "./repo";
import type { Attachment, Memo, MemoVersion, Quote, TagPin } from "./types";

export const BACKUP_FORMAT = "flow-memo-backup";
export const BACKUP_VERSION = 1;
const MAX_UNZIPPED = 2 * 1024 * 1024 * 1024;

type Manifest = {
  format: string;
  version: number;
  exportedAt: string;
  memos: Memo[];
  versions: MemoVersion[];
  attachments: (Omit<Attachment, "blob" | "uploaded"> & { file: string | null })[];
  tagPins: TagPin[];
};

export type LoadedBackup = { data: ImportData; exportedAt: string; missingFiles: number };

/** 1か月分のメモを、日付順の読める Markdown にする。 */
export function toMarkdown(month: string, memos: Memo[], files: Map<string, string>, tz: string): string {
  const out = [`# ${month}`];
  let day = "";
  for (const m of memos) {
    const d = dayKey(m.createdAt, tz);
    if (d !== day) out.push(`## ${(day = d)}`);
    out.push(`### ${formatDateTime(m.createdAt, tz).slice(11)}`);
    for (const q of m.quotes) out.push(`> ${q.text}${q.id ? `\n> \n> （引用元: ${q.id}）` : ""}`);
    if (m.body) out.push(m.body);
    for (const a of m.attachmentIds) if (files.get(a)) out.push(`![画像](../${files.get(a)})`);
    out.push(`<!-- id: ${m.id} -->`);
  }
  return `${out.join("\n\n")}\n`;
}

export async function createBackup(data: ImportData, tz: string): Promise<{ blob: Blob; missing: number }> {
  const { zip, strToU8 } = await import("fflate");
  const entries: AsyncZippable = {};
  const files = new Map<string, string>();
  const attachments: Manifest["attachments"] = [];
  let missing = 0;
  for (const { blob, uploaded, ...meta } of data.attachments) {
    void uploaded;
    let file: string | null = null;
    if (blob) {
      file = `attachments/${meta.id}.${IMAGE_EXT[meta.mime] ?? "bin"}`;
      files.set(meta.id, file);
      // 画像はすでに圧縮されているので、そのまま格納する
      entries[file] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    } else missing++;
    attachments.push({ ...meta, file });
  }
  const months = new Map<string, Memo[]>();
  for (const m of [...data.memos].filter((x) => !x.trashedAt).sort((a, b) => a.createdAt - b.createdAt)) {
    const k = dayKey(m.createdAt, tz).slice(0, 7);
    months.set(k, [...(months.get(k) ?? []), m]);
  }
  for (const [month, memos] of months) entries[`markdown/${month}.md`] = strToU8(toMarkdown(month, memos, files, tz));
  const manifest: Manifest = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(),
    memos: data.memos, versions: data.versions, attachments, tagPins: data.tagPins,
  };
  entries["backup.json"] = strToU8(JSON.stringify(manifest, null, 1));
  const bytes = await new Promise<Uint8Array>((ok, ng) => zip(entries, { level: 6 }, (e, d) => (e ? ng(e) : ok(d))));
  return { blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }), missing };
}

// ---- 読み込み。ファイルの中身は信用せず、形を確かめたものだけを取り込む ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = () => new Error("バックアップの内容を読み取れませんでした。ファイルが壊れているか、対応していない形式です。");
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad();
  return v as Obj;
};
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw bad();
  return v;
};
const str = (v: unknown): string => {
  if (typeof v !== "string") throw bad();
  return v;
};
const id = (v: unknown): string => {
  if (!UUID.test(str(v))) throw bad();
  return (v as string).toLowerCase();
};
const time = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 8.64e15) throw bad();
  return Math.round(v);
};
const timeOrNull = (v: unknown) => (v === null || v === undefined ? null : time(v));
const content = (o: Obj) => ({
  body: str(o.body),
  quotes: list(o.quotes).map((q): Quote => ({ id: str(obj(q).id) === "" ? "" : id(obj(q).id), text: str(obj(q).text).slice(0, 1000) })),
  attachmentIds: list(o.attachmentIds).map(id),
});

export function parseManifest(json: unknown): Manifest {
  const o = obj(json);
  if (o.format !== BACKUP_FORMAT) throw new Error("flow-memo のバックアップではありません。");
  if (typeof o.version !== "number" || o.version > BACKUP_VERSION) throw new Error("新しい版で作られたバックアップです。アプリを更新してから読み込んでください。");
  const memos = list(o.memos).map((x): Memo => {
    const m = obj(x);
    return {
      id: id(m.id), ...content(m), createdAt: time(m.createdAt), updatedAt: time(m.updatedAt),
      pinnedAt: timeOrNull(m.pinnedAt), trashedAt: timeOrNull(m.trashedAt), purgedAt: null,
    };
  });
  const known = new Set(memos.map((m) => m.id));
  return {
    format: BACKUP_FORMAT,
    version: o.version,
    exportedAt: str(o.exportedAt),
    memos,
    versions: list(o.versions).map((x): MemoVersion => {
      const v = obj(x);
      const reason = str(v.reason);
      return {
        id: id(v.id), memoId: id(v.memoId), ...content(v), savedAt: time(v.savedAt),
        reason: reason === "conflict" || reason === "restore" || reason === "backup" ? reason : "edit",
      };
    }).filter((v) => known.has(v.memoId)),
    attachments: list(o.attachments).map((x) => {
      const a = obj(x);
      if (!(IMAGE_TYPES as readonly string[]).includes(str(a.mime))) throw bad();
      return {
        id: id(a.id), memoId: id(a.memoId), mime: str(a.mime), size: time(a.size), width: time(a.width), height: time(a.height),
        createdAt: time(a.createdAt), file: a.file === null ? null : str(a.file),
      };
    }).filter((a) => known.has(a.memoId)),
    tagPins: list(o.tagPins).map((x) => {
      const p = obj(x);
      return { key: str(p.key), path: str(p.path), pinned: p.pinned === true, updatedAt: time(p.updatedAt) };
    }),
  };
}

export async function readBackup(file: Blob): Promise<LoadedBackup> {
  const { unzip, strFromU8 } = await import("fflate");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let total = 0;
  const files = await new Promise<Unzipped>((ok, ng) =>
    unzip(
      bytes,
      {
        filter: (f) => {
          total += f.originalSize;
          return total <= MAX_UNZIPPED && (f.name === "backup.json" || f.name.startsWith("attachments/"));
        },
      },
      (e, d) => (e ? ng(new Error("ZIPファイルを開けませんでした。")) : ok(d)),
    ),
  );
  if (total > MAX_UNZIPPED) throw new Error("バックアップが大きすぎて読み込めません。");
  if (!files["backup.json"]) throw new Error("backup.json が見つかりません。flow-memo のバックアップZIPを選んでください。");
  let json: unknown;
  try {
    json = JSON.parse(strFromU8(files["backup.json"]));
  } catch {
    throw bad();
  }
  const m = parseManifest(json);
  let missingFiles = 0;
  const attachments: Attachment[] = [];
  for (const { file: name, ...meta } of m.attachments) {
    const raw = name ? files[name] : undefined;
    try {
      if (!raw) throw bad();
      const img = await checkImage(new Blob([raw as Uint8Array<ArrayBuffer>]));
      attachments.push({ ...meta, mime: img.mime, size: img.size, width: img.width, height: img.height, blob: img.blob, uploaded: 0 });
    } catch {
      missingFiles++;
    }
  }
  return { data: { memos: m.memos, versions: m.versions, attachments, tagPins: m.tagPins }, exportedAt: m.exportedAt, missingFiles };
}
