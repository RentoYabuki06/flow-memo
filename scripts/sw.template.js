/* 初回の読み込み後は、オフラインでもアプリを起動できるようにする。
   保存するのは公開されているアプリ本体のファイルだけ。メモや画像、同期先との通信には触れない。 */
const CACHE = "flow-memo-__VERSION__";
const FILES = __FILES__;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("flow-memo-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = e.request.mode === "navigate" ? "/" : url.pathname;
  if (!FILES.includes(path)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(path)).then((hit) => hit ?? fetch(e.request)));
});

// ---- 毎日のテーマ ----
// 届くのは合図だけで、中身は空。テーマは端末の中で日付から選ぶので、通知の中継先に内容は渡らない
const THEMES = __THEMES__;

function themeIndex(now) {
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
  return day % THEMES.length;
}

self.addEventListener("push", (e) => {
  const theme = themeIndex(new Date());
  e.waitUntil(
    self.registration.showNotification("今日、このテーマで書いてみませんか", {
      body: THEMES[theme],
      icon: "/icons/icon-192.png",
      tag: "daily-theme",
      data: { theme },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const theme = e.notification.data?.theme;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      const open = list[0];
      if (!open) return self.clients.openWindow(`/?theme=${theme}`);
      open.postMessage({ type: "theme", theme });
      return open.focus();
    }),
  );
});
