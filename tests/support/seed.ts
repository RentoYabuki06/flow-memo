/**
 * 開発・検証用のテストデータ。アプリ本体には含まれず、バックアップZIPとして「ファイルから復元」で読み込む。
 * 同じ引数なら毎回同じ内容になる。
 * 使い方: npm run seed [-- 件数]  →  .tmp/seed.zip
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { crc32 } from "node:zlib";
import { strToU8, zipSync, type Zippable } from "fflate";

const SHORT = ["朝の空気が冷たくて、少し歩いただけで目が覚めた。", "電車で隣の人が紙の地図を広げていた。", "昼のうどんがおいしかった。出汁は昆布だと思う。", "一文だけ残しておく。続きは帰ってから。", "本屋で背表紙だけ眺めて帰ってきた。", "今日は書くことがない、と書いた。", "雨の音を聞きながら洗濯物をたたむ。🌧️", "会議のあと、言えなかったことのほうが気になる。"];
const TAGS = ["#習慣", "#読書/小説", "#読書/技術書", "#研究/ペプチド", "#研究/装置", "#あとで書く", "#仕事/会議", "#散歩"];
const ASK = ["なぜ朝のほうが素直な文章になるのか。", "続けることと、惰性で続くことの違いは何か。", "便利になって失ったものを一つ挙げるなら。", "書き直す前の文章には、何が残っているのか。"];
const LONG = ["書きはじめる前に題を決めようとすると、手が止まる。題は書いたあとに見つかるもので、先に置くと文章がそれに合わせようとしてしまう。", "机に向かって最初の五分は、たいてい昨日の続きを考えている。それを追い出すのではなく、そのまま書いてしまうほうが早い。", "読み返すと、当時の自分は思ったより慎重だった。言い切っていないところに、いちばん考えた跡がある。", "同じ道を歩いていても、季節が変わると目に入るものが違う。文章も同じで、読む側の季節が変わる。"];

/** 単色のPNG。 */
function png(size: number, rgb: [number, number, number]): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: size }, () => Buffer.from(rgb))]);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))), chunk("IEND", Buffer.alloc(0))]));
}

export function makeSeed(count: number, today: number): Uint8Array {
  let s = 20261229;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join("");
  const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
  const DAY = 86_400_000;
  const midnight = Math.floor((today + 9 * 3_600_000) / DAY) * DAY - 9 * 3_600_000;
  // 書かなかった日も混ぜる。今日は空けておく
  const span = Math.max(150, Math.ceil(count / 12));
  const days = Array.from({ length: span }, (_, i) => midnight - (i + 1) * DAY).filter((_, i) => i < 4 || rnd() > 0.32);
  // 日によって書く量を変える
  const weight = days.map(() => 0.3 + rnd() ** 3 * 5);
  const sum = weight.reduce((a, b) => a + b, 0);
  const edge = weight.map(((acc) => (w: number) => (acc += w / sum))(0));
  const memos: Record<string, unknown>[] = [];
  const attachments: Record<string, unknown>[] = [];
  const files: Zippable = {};
  for (let i = 0; i < count; i++) {
    const at = days[Math.max(0, edge.findIndex((e) => i / count < e))]! + Math.floor((7 + rnd() * 15) * 3_600_000);
    const id = uuid();
    const r = rnd();
    let body = r < 0.1 ? `${pick(ASK)}\n#問い` : r < 0.25 ? Array.from({ length: 4 + Math.floor(rnd() * 6) }, () => pick(LONG)).join("\n\n") : r < 0.32 ? `**今日のこと**\n- ${pick(SHORT)}\n- ${pick(SHORT)}\n- ${pick(SHORT)}` : r < 0.36 ? `${pick(SHORT)}\nhttps://example.com/articles/${i}#section` : pick(SHORT);
    if (r >= 0.1 && rnd() < 0.55) body += `\n${pick(TAGS)}`;
    const attachmentIds: string[] = [];
    if (i % 23 === 5 && attachments.length < 40) {
      const a = uuid();
      const bytes = png(160, [120 + Math.floor(rnd() * 100), 150 + Math.floor(rnd() * 80), 130 + Math.floor(rnd() * 80)]);
      files[`attachments/${a}.png`] = [bytes, { level: 0 }];
      attachments.push({ id: a, memoId: id, mime: "image/png", size: bytes.length, width: 160, height: 160, createdAt: at, file: `attachments/${a}.png` });
      attachmentIds.push(a);
    }
    memos.push({ id, body, quotes: [], attachmentIds, createdAt: at, updatedAt: at, pinnedAt: i === 9 ? at : null, trashedAt: null });
  }
  for (let i = 0; i + 20 < memos.length; i += 17) {
    const src = memos[i + 20]!;
    if ((src.createdAt as number) < (memos[i]!.createdAt as number)) memos[i]!.quotes = [{ id: src.id, text: String(src.body).replace(/\s+/g, " ").slice(0, 100) }];
  }
  files["backup.json"] = strToU8(JSON.stringify({ format: "flow-memo-backup", version: 1, exportedAt: new Date(today).toISOString(), memos, versions: [], attachments, tagPins: [{ key: "研究", path: "研究", pinned: true, updatedAt: today }] }));
  return zipSync(files, { level: 1 });
}

if (process.argv[1]?.endsWith("seed.ts")) {
  const n = Number(process.argv[2] ?? 240);
  mkdirSync(".tmp", { recursive: true });
  writeFileSync(".tmp/seed.zip", makeSeed(n, Date.now()));
  console.log(`.tmp/seed.zip に${n}件を書き出しました。設定 →「ファイルから復元」で読み込めます。`);
}
