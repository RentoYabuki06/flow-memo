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
// 届くのは合図だけで、中身は空。テーマは端末の中で選ぶので、通知の中継先に内容は渡らない。
// 自分で残した「問い」を先に出し、なければテーマ集から日付で選ぶ（src/lib/dailyTheme.ts と同じ計算）
const THEMES = __THEMES__;

function themeIndex(now) {
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
  return day % THEMES.length;
}

function pickQuestion(queue, asked, day, chosen) {
  return (chosen?.day === day ? queue.find((q) => q.id === chosen.id) : undefined) ?? queue.find((q) => asked[q.id] === day) ?? queue.find((q) => asked[q.id] === undefined);
}

const read = async (key) => (await (await caches.open("daily-theme")).match(key))?.json();

// 合図には中身がないので、直前に過ぎた時刻がどちらかで朝と夜を見分ける。
// 端末の時計が少し遅れていても取り違えないよう、5分の余裕を見る
function kindAt(minute, morning, night) {
  if (night === null || night === undefined) return "morning";
  const since = (m) => (minute + 5 - m + 1440) % 1440;
  return since(night) < since(morning) ? "night" : "morning";
}

async function pushKind(now) {
  try {
    const trial = await read("/__theme/trial");
    if (trial && now.getTime() < trial.until) return trial.kind;
    const s = await read("/__theme/schedule");
    if (!s) return "morning";
    const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: s.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
    return kindAt(h * 60 + m, s.morning, s.night);
  } catch {
    return "morning";
  }
}

async function nextQuestion(now) {
  try {
    const store = await caches.open("daily-theme");
    const asked = (await read("/__theme/asked")) ?? {};
    const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
    const q = pickQuestion((await read("/__theme/queue")) ?? [], asked, day, await read("/__theme/chosen"));
    if (q) await store.put("/__theme/asked", new Response(JSON.stringify({ ...asked, [q.id]: day })));
    return q;
  } catch {
    return undefined; // 読めなくても、テーマ集からは必ず出す
  }
}

async function showTheme() {
  const now = new Date();
  if ((await pushKind(now)) === "night")
    return self.registration.showNotification("明日の朝は、何をテーマに書きますか", {
      body: "タップして決めておくと、朝の通知で届きます",
      icon: "/icons/icon-192.png",
      tag: "daily-theme",
      data: { tomorrow: true },
    });
  const question = await nextQuestion(now);
  const theme = themeIndex(now);
  await self.registration.showNotification("今日、このテーマで書いてみませんか", {
    body: question?.text ?? THEMES[theme],
    icon: "/icons/icon-192.png",
    tag: "daily-theme",
    data: question ? { question: question.id } : { theme },
  });
}

self.addEventListener("push", (e) => e.waitUntil(showTheme()));

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { theme, question, tomorrow } = e.notification.data ?? {};
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      const open = list[0];
      if (!open) return self.clients.openWindow(tomorrow ? "/#/tomorrow" : question ? `/?question=${encodeURIComponent(question)}` : `/?theme=${theme}`);
      open.postMessage(tomorrow ? { type: "tomorrow" } : { type: "theme", theme, question });
      return open.focus();
    }),
  );
});
