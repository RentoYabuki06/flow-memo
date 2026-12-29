// 書き出した out/ を配信する小さなサーバー（手元での確認用）。使い方: npm start [-- ポート番号]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const OUT = path.resolve(process.env.OUT_DIR ?? "out");
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4321);
const HOST = process.env.HOST ?? "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".txt": "text/plain", ".woff2": "font/woff2" };

if (!existsSync(path.join(OUT, "index.html"))) {
  console.error("先に npm run build を実行してください。");
  process.exit(1);
}
createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = path.join(OUT, url === "/" ? "index.html" : url);
  const found = file.startsWith(OUT + path.sep) && existsSync(file) && statSync(file).isFile();
  if (!found) file = path.join(OUT, "404.html");
  res.writeHead(found ? 200 : 404, {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "cache-control": url.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
  });
  createReadStream(file).pipe(res);
}).on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `ポート ${PORT} はほかのアプリが使っています。npm start -- 5000 のように別の番号を指定してください。` : e.message);
  process.exit(1);
}).listen(PORT, HOST, () => console.log(`http://localhost:${PORT}`));
