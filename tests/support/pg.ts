/** 検証用に、使い捨ての PostgreSQL を起動して本番と同じマイグレーションを流す。 */
import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

const ROOT = path.resolve(import.meta.dirname, "../..");

function binDir(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const base = "/usr/lib/postgresql";
  if (existsSync(base)) {
    const v = readdirSync(base).filter((d) => existsSync(`${base}/${d}/bin/initdb`)).sort((a, b) => Number(b) - Number(a))[0];
    if (v) return `${base}/${v}/bin`;
  }
  return path.dirname(execFileSync("which", ["initdb"]).toString().trim());
}

export function freePort(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}

// Supabase が用意する auth / storage のうち、マイグレーションが参照する部分だけを再現する
const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
grant usage on schema auth, storage, public to anon, authenticated, service_role;
-- 実際のプロジェクトで新しい表に自動で付く権限
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, mime text, bytes bytea, unique (bucket_id, name));
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

export type TestDb = { pool: pg.Pool; as: <T>(uid: string | null, fn: (c: pg.PoolClient) => Promise<T>) => Promise<T>; asServer: (fn: string, args: Record<string, unknown>) => Promise<unknown>; addUser: (email: string) => Promise<string>; stop: () => Promise<void> };

export async function startPg(): Promise<TestDb> {
  const bin = binDir();
  const dir = mkdtempSync(path.join(tmpdir(), "flow-memo-pg-"));
  const port = await freePort();
  const opts: { uid?: number; gid?: number; stdio: "ignore"; cwd: string } = { stdio: "ignore", cwd: "/" };
  if (process.getuid?.() === 0) {
    // PostgreSQL は root では起動できない
    opts.uid = Number(execFileSync("id", ["-u", "postgres"]).toString());
    opts.gid = Number(execFileSync("id", ["-g", "postgres"]).toString());
    chownSync(dir, opts.uid, opts.gid);
  }
  execFileSync(`${bin}/initdb`, ["-D", `${dir}/data`, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--locale=C.UTF-8"], opts);
  execFileSync(`${bin}/pg_ctl`, ["-D", `${dir}/data`, "-w", "-l", `${dir}/log`, "-o", `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"], opts);
  const pool = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", database: "postgres", max: 10 });
  await pool.query(STUBS);
  const migrations = path.join(ROOT, "supabase/migrations");
  for (const f of readdirSync(migrations).sort()) await pool.query(readFileSync(path.join(migrations, f), "utf8"));

  return {
    pool,
    async as(uid, fn) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid ?? "" })]);
        const r = await fn(c);
        await c.query("commit");
        return r;
      } catch (e) {
        await c.query("rollback");
        throw e;
      } finally {
        c.release();
      }
    },
    /** サーバー用の鍵での関数呼び出し（PostgREST の /rpc に相当） */
    async asServer(fn, args) {
      if (!/^push_\w+$/.test(fn)) throw new Error(fn);
      const c = await pool.connect();
      try {
        await c.query("begin; set local role service_role");
        const names = Object.keys(args);
        const r = await c.query(`select * from public.${fn}(${names.map((k, i) => `${k} := $${i + 1}`).join(", ")})`, Object.values(args));
        await c.query("commit");
        return ["push_config", "push_save_vapid", "push_forget"].includes(fn) ? r.rows[0]?.[fn] : r.rows;
      } catch (e) {
        await c.query("rollback");
        throw e;
      } finally {
        c.release();
      }
    },
    addUser: async (email) => (await pool.query("insert into auth.users (email) values ($1) on conflict (email) do update set email = excluded.email returning id", [email])).rows[0].id,
    async stop() {
      await pool.end();
      execFileSync(`${bin}/pg_ctl`, ["-D", `${dir}/data`, "-m", "immediate", "stop"], opts);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
