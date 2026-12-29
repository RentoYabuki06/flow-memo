// 静的書き出しの仕上げ。CSP をHTMLに入れ、Service Worker に配信ファイルの一覧を渡す。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
// 設定漏れのまま公開すると、同期のない版に置き換わってしまう。その前に止める
if (process.env.VERCEL_ENV === "production" && !(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
  console.error("Vercel の環境変数 NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY を設定してください。");
  process.exit(1);
}
const OUT = "out";
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : "";

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = path.join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

for (const file of walk(OUT).filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(file, "utf8");
  // インラインスクリプトは内容のハッシュで許可し、それ以外の差し込みを動かさない
  const hashes = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  const csp = [
    "default-src 'none'",
    `script-src 'self' ${[...new Set(hashes)].join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    `connect-src 'self' ${supabase}`.trim(),
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  writeFileSync(file, html.replace(/<head>/, `<head><meta http-equiv="Content-Security-Policy" content="${csp}"/>`));
}

const files = walk(OUT)
  .map((f) => `/${path.relative(OUT, f).split(path.sep).join("/")}`)
  .filter((f) => /\.(js|css|png|svg|ico|webmanifest|woff2)$/.test(f) && f !== "/sw.js");
const version = createHash("sha256");
version.update(readFileSync("scripts/sw.template.js")).update(readFileSync("src/lib/themes.json"));
for (const f of [...files, "/index.html"].sort()) version.update(f).update(readFileSync(path.join(OUT, f)));
const sw = readFileSync("scripts/sw.template.js", "utf8")
  .replace("__VERSION__", version.digest("hex").slice(0, 16))
  .replace("__FILES__", JSON.stringify(["/", ...files]))
  .replace("__THEMES__", JSON.stringify(JSON.parse(readFileSync("src/lib/themes.json", "utf8"))));
writeFileSync(path.join(OUT, "sw.js"), sw);
console.log(`out/ を仕上げました（${files.length + 1}ファイルをオフライン用に登録）`);
