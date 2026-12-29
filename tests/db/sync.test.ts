import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDraft, newId, Repo, type RemoteMemo } from "@/lib/repo";
import { RemoteError, SyncEngine, type PushResult, type Remote } from "@/lib/sync/engine";
import type { AttachmentMeta, MemoVersion, TagPin } from "@/lib/types";
import { startPg, type TestDb } from "../support/pg.ts";

let db: TestDb;
beforeAll(async () => void (db = await startPg()));
afterAll(() => db.stop());

/** 本物の PostgreSQL と RLS を通す同期先。 */
class PgRemote implements Remote {
  loseNextReply = false;
  offline = false;
  files = new Map<string, Blob>();
  constructor(private uid: string) {}
  private async rpc(sql: string, args: unknown[]) {
    if (this.offline) throw new RemoteError("network", "network");
    try {
      return (await db.as(this.uid, (c) => c.query(sql, args))).rows[0].r;
    } catch (e) {
      throw new RemoteError(String(e), "rejected");
    }
  }
  async push(ops: Parameters<Remote["push"]>[0]): Promise<PushResult[]> {
    const r = await this.rpc("select push_ops($1::jsonb) r", [JSON.stringify(ops.map(({ op, baseRev }) => ({ ...op, baseRev })))]);
    if (this.loseNextReply) {
      this.loseNextReply = false;
      throw new RemoteError("network", "network");
    }
    return r;
  }
  async pull(since: number, limit: number) {
    const r = await this.rpc("select pull_changes($1, $2) r", [since, limit]);
    const of = <T>(k: string): T[] => r.changes.filter((c: { kind: string }) => c.kind === k).map((c: { data: T }) => c.data);
    return { memos: of<RemoteMemo>("memo"), versions: of<MemoVersion>("version"), pins: of<TagPin>("tagPin"), next: r.next, more: r.more };
  }
  async upload(m: AttachmentMeta, b: Blob) { this.files.set(m.id, b); }
  async download(m: AttachmentMeta) { return this.files.get(m.id)!; }
  async removeFiles() {}
}

let n = 0;
async function device(uid: string, remote = new PgRemote(uid)) {
  const repo = new Repo(uid, `test-${n++}`);
  await repo.open();
  const engine = new SyncEngine(repo, remote);
  return { repo, remote, sync: () => engine.sync(), engine, write: (body: string, extra = {}) => repo.saveNew({ ...emptyDraft(), body, ...extra }) };
}
const edit = (d: Awaited<ReturnType<typeof device>>, id: string, body: string) =>
  d.repo.saveEdit({ ...emptyDraft(`edit:${id}`), memoId: id, body, baseBody: d.repo.index.get(id)!.body });
const bodies = (d: Awaited<ReturnType<typeof device>>) => d.repo.index.active().map((m) => m.body).sort();

describe("同期", () => {
  it("オフラインで書いたものが、応答が失われて再送しても別端末にちょうど1件だけ届く", async () => {
    const uid = await db.addUser("a@example.com");
    const [a, b] = [await device(uid), await device(uid)];
    a.remote.offline = true;
    const id = await a.write("機内で書いた #旅");
    await a.sync();
    expect(a.engine.snapshot.status).toBe("error");
    expect(await a.repo.pendingCount()).toBe(1);
    a.remote.offline = false;
    a.remote.loseNextReply = true;
    await a.sync();
    expect(await a.repo.pendingCount()).toBe(1);
    await edit(a, id, "機内で書いた。続き #旅"); // 応答待ちの間にも書ける
    await a.sync();
    expect(await a.repo.pendingCount()).toBe(0);
    await b.sync();
    expect(bodies(b)).toEqual(["機内で書いた。続き #旅"]);
    expect(await a.repo.conflicts()).toEqual([]);
    expect(b.repo.index.days).toEqual(a.repo.index.days);
    expect((await b.repo.versions(id)).map((v) => v.body)).toEqual(["機内で書いた #旅"]);
  });

  it("同じ版からの同時編集では両方の原稿が残り、どちらの端末からも読める", async () => {
    const uid = await db.addUser("b@example.com");
    const [a, b] = [await device(uid), await device(uid)];
    const id = await a.write("初稿");
    await a.sync(); await b.sync();
    await edit(a, id, "Macの続き");
    await edit(b, id, "スマホの続き");
    await a.sync(); await b.sync(); await a.sync();
    const [c] = await b.repo.conflicts();
    expect(c).toMatchObject({ kind: "content", local: { body: "スマホの続き" }, remote: { body: "Macの続き" } });
    expect(bodies(a)).toEqual(bodies(b));
    expect((await a.repo.versions(id)).map((v) => v.body).sort()).toEqual(["スマホの続き", "初稿"].sort().concat(["初稿"]).sort());
    await b.repo.resolveConflict(c!, "both");
    await b.sync(); await a.sync();
    expect(bodies(a)).toEqual(["Macの続き", "スマホの続き"].sort());
    expect(await b.repo.conflicts()).toEqual([]);
  });

  it("別々の項目の変更は自動でまとまる", async () => {
    const uid = await db.addUser("c@example.com");
    const [a, b] = [await device(uid), await device(uid)];
    const id = await a.write("本文");
    await a.sync(); await b.sync();
    await a.repo.setPinned(id, true);
    await edit(b, id, "本文を直した");
    await a.sync(); await b.sync(); await a.sync();
    for (const d of [a, b]) {
      expect(d.repo.index.get(id)).toMatchObject({ body: "本文を直した", pinnedAt: expect.any(Number) });
      expect(await d.repo.conflicts()).toEqual([]);
    }
  });

  it("完全削除したメモは古い端末から復活せず、書き足した内容は競合に残る", async () => {
    const uid = await db.addUser("d@example.com");
    const [a, old] = [await device(uid), await device(uid)];
    const [x, y] = [await a.write("消すメモ"), await a.write("消すメモ2")];
    await a.sync(); await old.sync();
    await old.repo.setPinned(x, true);
    await edit(old, y, "古い端末で書き足した");
    await a.repo.purge([x, y]);
    await a.sync(); await old.sync(); await a.sync();
    expect(bodies(a)).toEqual([]);
    expect(bodies(old)).toEqual([]);
    const cs = await old.repo.conflicts();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ kind: "purged", local: { body: "古い端末で書き足した" } });
    await old.repo.resolveConflict(cs[0]!, "both");
    await old.sync(); await a.sync();
    expect(bodies(a)).toEqual(["古い端末で書き足した"]);
    const left = await db.pool.query("select body from memos where user_id = $1 and id = any($2)", [uid, [x, y]]);
    expect(left.rows.every((r) => r.body === "")).toBe(true);
    expect((await db.pool.query("select 1 from memo_versions where user_id = $1", [uid])).rowCount).toBe(0);
  });

  it("ゴミ箱と編集が重なったら、書いた内容を残したままゴミ箱に留めて知らせる", async () => {
    const uid = await db.addUser("e@example.com");
    const [a, b] = [await device(uid), await device(uid)];
    const id = await a.write("元");
    await a.sync(); await b.sync();
    await a.repo.trash(id);
    await edit(b, id, "元に追記");
    await a.sync(); await b.sync(); await a.sync();
    expect(b.repo.index.get(id)).toMatchObject({ body: "元に追記", trashedAt: expect.any(Number) });
    expect(a.repo.index.get(id)).toMatchObject({ body: "元に追記", trashedAt: expect.any(Number) });
    const [c] = await b.repo.conflicts();
    expect(c!.kind).toBe("trashed");
    await b.repo.resolveConflict(c!, "local");
    await b.sync(); await a.sync();
    expect(bodies(a)).toEqual(["元に追記"]);
  });

  it("引用・固定タグ・復元が一致し、500件を取り込める", async () => {
    const uid = await db.addUser("f@example.com");
    const [a, b] = [await device(uid), await device(uid)];
    const src = await a.write("元の考え #問い");
    const cite = await a.write("今の意見", { quotes: [{ id: src, text: "元の考え" }] });
    await a.repo.setTagPinned("問い", true);
    await a.repo.renameTag("問い", "問い/朝");
    const now = Date.now();
    const memos = Array.from({ length: 500 }, (_, i) => ({
      id: newId(), body: `取り込み${i}`, quotes: [], attachmentIds: [], createdAt: now - i * 1000, updatedAt: now, pinnedAt: null, trashedAt: null, purgedAt: null,
    }));
    const data = { memos, versions: [], attachments: [], tagPins: [] };
    expect(await a.repo.importData(data)).toMatchObject({ added: 500 });
    expect(await a.repo.importData(data)).toMatchObject({ added: 0, same: 500 });
    await a.sync(); await b.sync();
    expect(b.repo.index.active()).toHaveLength(502);
    expect(b.repo.index.citing(src).map((m) => m.id)).toEqual([cite]);
    expect((await b.repo.pinnedTags()).map((p) => p.path)).toEqual(["問い/朝"]);
    await a.repo.trash(cite); await a.sync(); await b.sync();
    expect(b.repo.index.citing(src)).toEqual([]);
    await b.repo.restore(cite); await b.sync(); await a.sync();
    expect(a.repo.index.citing(src).map((m) => m.id)).toEqual([cite]);
  });

  it("受け付けられないメモがあっても、ほかのメモの同期は止まらない", async () => {
    const uid = await db.addUser("g@example.com");
    const a = await device(uid);
    await a.write("参照先のない引用", { quotes: [{ id: newId(), text: "他人のメモ" }] });
    await a.write("普通のメモ");
    await a.sync();
    expect(a.engine.snapshot.status).toBe("error");
    expect(await a.repo.pendingCount()).toBe(1);
    expect(bodies(a)).toHaveLength(2);
    expect((await db.pool.query("select body from memos where user_id = $1", [uid])).rows).toEqual([{ body: "普通のメモ" }]);
  });
});

describe("アクセス制御", () => {
  it("別ユーザーの行は読めず、書けず、引用もできない", async () => {
    const [u1, u2] = [await db.addUser("x@example.com"), await db.addUser("y@example.com")];
    const a = await device(u1);
    const id = await a.write("秘密の文章");
    await a.repo.setTagPinned("秘密", true);
    await edit(a, id, "秘密の文章2");
    await a.sync();
    for (const t of ["memos", "memo_versions", "tag_pins", "memo_quotes", "attachments", "applied_ops", "sync_counters"]) {
      expect((await db.as(u2, (c) => c.query(`select * from ${t}`))).rows, t).toEqual([]);
      await expect(db.as(null, (c) => c.query(`select * from ${t}`)), t).rejects.toThrow(/permission denied/);
      await expect(db.as(u1, (c) => c.query(`truncate ${t} cascade`)), t).rejects.toThrow(/permission denied/);
    }
    expect((await db.as(u2, (c) => c.query("select pull_changes(0, 100) r"))).rows[0].r.changes).toEqual([]);
    await expect(db.as(null, (c) => c.query("select pull_changes(0, 100)"))).rejects.toThrow(/permission denied/);
    expect((await db.as(u2, (c) => c.query("update memos set body = 'x' where id = $1", [id]))).rowCount).toBe(0);
    await expect(db.as(u2, (c) => c.query("insert into memos (user_id, id, body, created_at, updated_at, rev, seq) values ($1, gen_random_uuid(), 'x', now(), now(), 1, 99)", [u1]))).rejects.toThrow(/row-level security/);

    const b = await device(u2);
    await b.write("他人のメモを引用", { quotes: [{ id, text: "推測したID" }] });
    await b.sync();
    expect(b.engine.snapshot.status).toBe("error");
    expect((await db.as(u2, (c) => c.query("select * from memo_quotes"))).rows).toEqual([]);
  });

  it("画像は本人のフォルダにしか置けず、本人しか読めない", async () => {
    const [u1, u2] = [await db.addUser("p@example.com"), await db.addUser("q@example.com")];
    const put = (uid: string, owner: string) => db.as(uid, (c) => c.query("insert into storage.objects (bucket_id, name) values ('attachments', $1)", [`${owner}/m/${newId()}`]));
    await put(u1, u1);
    await expect(put(u2, u1)).rejects.toThrow(/row-level security/);
    expect((await db.as(u1, (c) => c.query("select * from storage.objects"))).rowCount).toBe(1);
    expect((await db.as(u2, (c) => c.query("select * from storage.objects"))).rowCount).toBe(0);
    expect((await db.as(null, (c) => c.query("select * from storage.objects"))).rowCount).toBe(0);
    expect((await db.pool.query("select public from storage.buckets")).rows).toEqual([{ public: false }]);
  });
});
