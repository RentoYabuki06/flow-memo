// E2E 用に「この端末のみ」と「同期あり」の2種類を書き出す
import { execSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync } from "node:fs";

mkdirSync(".tmp", { recursive: true });
for (const [name, url] of [["sync", "http://127.0.0.1:54399"], ["local", ""]]) {
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: url && "test-key" };
  execSync("npm run build", { stdio: ["ignore", "ignore", "inherit"], env });
  rmSync(`.tmp/out-${name}`, { recursive: true, force: true });
  renameSync("out", `.tmp/out-${name}`);
}
