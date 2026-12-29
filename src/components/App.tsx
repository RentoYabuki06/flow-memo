"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { takeAuthLink } from "@/lib/authLink";
import { loadAccount, saveAccount, type Account } from "@/lib/account";
import { quoteFrom, Repo } from "@/lib/repo";
import { isEmptyFilter } from "@/lib/search";
import { navigate, useRoute } from "@/lib/route";
import { SyncEngine } from "@/lib/sync/engine";
import { refreshSubscription } from "@/lib/push";
import { openQuestions, shareQuestions } from "@/lib/dailyTheme";
import { themeAt } from "@/lib/themes";
import { getSupabase, SupabaseRemote, syncConfigured } from "@/lib/sync/supabase";
import type { Memo } from "@/lib/types";
import { Ctx, flushDrafts, useApp, useDesktop, type AppContext, type Toast } from "./context";
import { Editor, loadDraft, type EditorHandle, type LoadedDraft } from "./Editor";
import { SettingsView } from "./Settings";
import { useDrawerSwipe } from "./useDrawerSwipe";
import { TomorrowView } from "./TomorrowView";
import { openSearch, Sidebar } from "./Sidebar";
import { applyTheme } from "./theme";
import { Notices, Timeline, useHomeFilter } from "./Timeline";
import { Button, Icon, IconButton, Link } from "./ui";
import { ConflictsView, MemoView, PrintView, RandomView, ReviewView, StatsView, TrashView } from "./views";

type Session = { account: Account | null; repo: Repo; engine: SyncEngine | null; draft: LoadedDraft };

async function openSession(account: Account | null): Promise<Session> {
  const repo = new Repo(account?.uid ?? null);
  await repo.open();
  const draft = await loadDraft(repo, "new");
  const engine = account ? new SyncEngine(repo, new SupabaseRemote(await getSupabase(), account.uid)) : null;
  return { account, repo, engine, draft };
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [update, setUpdate] = useState<ServiceWorker | null>(null);

  const toast = useCallback((text: string, action?: Toast["action"]) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 8000 : 4500);
  }, []);

  useEffect(() => {
    let on = true;
    if (syncConfigured) takeAuthLink();
    openSession(syncConfigured ? loadAccount() : null).then(
      (s) => (on ? setSession(s) : s.repo.close()),
      () => on && setFailed(true),
    );
    return () => void (on = false);
  }, []);

  useEffect(() => {
    if (!session) return;
    session.engine?.start();
    return () => session.engine?.stop();
  }, [session]);

  useEffect(() => {
    applyTheme();
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    m.addEventListener("change", applyTheme);
    return () => m.removeEventListener("change", applyTheme);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) window.location.reload();
    });
    window.addEventListener("flow-memo:reload", () => (reloading = true));
    void navigator.serviceWorker.register("/sw.js").then((reg) => {
      const ready = () => reg.waiting && navigator.serviceWorker.controller && setUpdate(reg.waiting);
      ready();
      reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", ready));
    }, () => {});
  }, []);

  const switchAccount = useCallback(async (account: Account | null) => {
    await flushDrafts();
    const next = await openSession(account);
    saveAccount(account);
    setSession((old) => {
      old?.engine?.stop();
      // 画面が切り替わり、前の画面の後始末が終わってから閉じる
      setTimeout(() => old?.repo.close(), 1000);
      return next;
    });
  }, []);

  if (failed)
    return (
      <main className="mx-auto max-w-md p-6 text-sm leading-relaxed">
        <h1 className="mb-2 font-semibold">端末の保存領域を開けませんでした</h1>
        <p>プライベートブラウズを使っているか、空き容量が足りない可能性があります。書いたものを残せないため、入力欄を表示していません。</p>
        <Button className="mt-4" onClick={() => window.location.reload()}>もう一度開く</Button>
      </main>
    );
  return (
    <>
      {session && <Shell key={session.repo.db.name} session={session} switchAccount={switchAccount} toast={toast} />}
      <div aria-live="polite" className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex min-h-11 max-w-md items-center gap-3 rounded-lg bg-ink py-1 pr-2 pl-4 text-sm text-bg shadow-lg">
            <span className="py-1.5 pr-2">{t.text}</span>
            {t.action && <button type="button" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }} className="min-h-11 px-2 font-semibold whitespace-nowrap underline underline-offset-2">{t.action.label}</button>}
          </div>
        ))}
        {update && (
          <div className="pointer-events-auto flex min-h-11 items-center gap-3 rounded-lg bg-ink py-1 pr-2 pl-4 text-sm text-bg shadow-lg">
            新しい版があります
            <button type="button" className="min-h-11 px-2 font-semibold underline underline-offset-2" onClick={() => void flushDrafts().then(() => { window.dispatchEvent(new Event("flow-memo:reload")); update.postMessage("skipWaiting"); })}>更新する</button>
          </div>
        )}
      </div>
    </>
  );
}

const TITLES: Record<string, string> = { "": "すべてのメモ", memo: "メモ", review: "今日の振り返り", random: "ランダムに読む", stats: "統計", trash: "ゴミ箱", settings: "設定", conflicts: "重なった変更", tomorrow: "明日の朝のテーマ" };

function useScrolled(): boolean {
  return useSyncExternalStore(
    (fn) => {
      window.addEventListener("scroll", fn, { passive: true });
      return () => window.removeEventListener("scroll", fn);
    },
    () => window.scrollY > 240,
    () => false,
  );
}

function Shell({ session, switchAccount, toast }: { session: Session } & Pick<AppContext, "switchAccount" | "toast">) {
  const { repo, engine, account, draft } = session;
  const route = useRoute();
  const editor = useRef<EditorHandle>(null);
  const [overlay, setOverlay] = useState(false);
  const compose = useCallback((m?: Memo) => {
    // 同じタップの中でフォーカスまで済ませないと、iOS でキーボードが開かない
    flushSync(() => setOverlay(true));
    editor.current?.open(m && quoteFrom(m));
  }, []);
  const composeTheme = useCallback((text: string) => {
    flushSync(() => setOverlay(true));
    editor.current?.open({ id: "", text });
  }, []);
  const ctx = useMemo<AppContext>(() => ({ repo, engine, account, switchAccount, toast, compose, composeTheme }), [repo, engine, account, switchAccount, toast, compose, composeTheme]);
  const print = route.view === "print";
  return (
    <Ctx value={ctx}>
      {/* 印刷中も入力欄を残し、書きかけを失わないようにする */}
      <div hidden={print}><Layout draft={draft} editor={editor} overlay={overlay} setOverlay={setOverlay} /></div>
      {print && <PrintView month={route.id} />}
    </Ctx>
  );
}

function Layout({ draft, editor, overlay, setOverlay }: { draft: LoadedDraft; editor: React.RefObject<EditorHandle | null>; overlay: boolean; setOverlay: (v: boolean) => void }) {
  const { compose, composeTheme, toast, repo, account } = useApp();
  const route = useRoute();
  const filter = useHomeFilter();
  const desktop = useDesktop();
  const scrolled = useScrolled();
  const drawer = useRef<HTMLDialogElement>(null);
  useDrawerSwipe(drawer, !desktop);
  const [searchOpen, setSearchOpen] = useState(false);
  const [write] = useState(() => new URLSearchParams(window.location.search).get("write") === "1");
  const home = route.view === "" || !(route.view in TITLES);
  const searching = home && (searchOpen || !!filter.text);

  useEffect(() => {
    const start = (n: unknown, question: unknown) => {
      const memo = typeof question === "string" ? repo.index.get(question) : undefined;
      if (memo && !memo.trashedAt) return compose(memo);
      const text = themeAt(n);
      if (text) composeTheme(text);
    };
    const onMessage = (e: MessageEvent<{ type?: string; theme?: unknown; question?: unknown }>) => {
      if (e.data?.type === "theme") start(e.data.theme, e.data.question);
      if (e.data?.type === "tomorrow") navigate("tomorrow");
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    const params = new URLSearchParams(window.location.search);
    const opened = params.get("theme");
    const question = params.get("question");
    if (opened !== null || question !== null) {
      window.history.replaceState(window.history.state, "", `/${window.location.hash}`);
      // 入力欄の準備が終わってから開く
      requestAnimationFrame(() => start(opened === null ? undefined : Number(opened), question));
    }
    return () => navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, [repo, compose, composeTheme]);

  // アプリを閉じている間も通知に使えるよう、考えたいことの候補を渡しておく
  useEffect(() => {
    const share = () => void shareQuestions(openQuestions(repo.index)).catch(() => {});
    share();
    return repo.index.subscribe(share);
  }, [repo]);

  useEffect(() => {
    if (account) void refreshSubscription(repo).catch(() => {});
  }, [repo, account]);

  useEffect(() => {
    if (write) window.history.replaceState(window.history.state, "", `/${window.location.hash}`);
    const open = () => setSearchOpen(true);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.isComposing) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("flow-memo:search", open);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("flow-memo:search", open);
      window.removeEventListener("keydown", key);
    };
  }, [write]);

  const title = home && filter.tags.length === 1 ? `#${filter.tags[0]}` : home && !isEmptyFilter(filter) ? "絞り込み" : TITLES[route.view] ?? "すべてのメモ";
  const showComposer = home && !searching;
  return (
    <div className="mx-auto min-h-dvh max-w-[1040px] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] desk:grid desk:grid-cols-[230px_minmax(0,1fr)] desk:gap-7 desk:px-4">
      {desktop && <aside className="sticky top-0 -ml-2.5 h-dvh overflow-y-auto py-6 [scrollbar-width:thin]"><Sidebar /></aside>}
      {!desktop && (
        <dialog ref={drawer} aria-label="メニュー" onClick={(e) => e.target === drawer.current && drawer.current.close()} className="drawer m-0 h-dvh max-h-none w-[min(19rem,85vw)] max-w-none overflow-y-auto bg-bg p-4 pt-[max(1rem,env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))]">
          <div className="flex justify-end"><IconButton icon="close" label="メニューを閉じる" className="relative z-10 -mt-2 -mr-2 -mb-9" onClick={() => drawer.current?.close()} /></div>
          <Sidebar onNavigate={() => drawer.current?.close()} />
        </dialog>
      )}
      <main className="min-w-0 px-3 pb-28 desk:px-0 desk:pt-4">
        <header className="sticky top-0 z-30 -mx-3 flex items-center bg-bg px-1 pt-[env(safe-area-inset-top)] desk:static desk:mx-0 desk:px-0">
          {!desktop && <IconButton icon="menu" label="メニュー" onClick={() => drawer.current?.showModal()} />}
          {route.view === "memo" && <IconButton icon="left" label="戻る" onClick={() => (window.history.length > 1 ? window.history.back() : navigate(""))} />}
          <h1 className="min-w-0 flex-1 truncate py-2.5 text-sm font-medium desk:px-1">{home && isEmptyFilter(filter) ? title : home ? <Link to="" className="hover:underline">{title}</Link> : title}</h1>
          <IconButton icon="search" label="検索（⌘/Ctrl + K）" onClick={openSearch} />
        </header>
        <div className="flex flex-col gap-3 pt-1">
          {/* 入力欄は常に1つだけ置き、画面を移っても書きかけを保つ */}
          <div className={showComposer || overlay ? "" : "hidden"}>
            <Editor ref={editor} initial={draft} startOpen={write && !desktop} onOverlay={setOverlay} onSaved={() => (!home || !isEmptyFilter(filter) || scrolled || !desktop) && toast("保存しました")} />
          </div>
          {home && <Notices />}
          {home && <Timeline searching={searching} setSearching={setSearchOpen} />}
          {route.view === "memo" && <MemoView key={route.id} id={route.id} />}
          {route.view === "review" && <ReviewView />}
          {route.view === "random" && <RandomView />}
          {route.view === "stats" && <StatsView />}
          {route.view === "trash" && <TrashView />}
          {route.view === "settings" && <SettingsView />}
          {route.view === "tomorrow" && <TomorrowView />}
          {route.view === "conflicts" && <ConflictsView />}
        </div>
      </main>
      {!overlay && (scrolled || !showComposer) && (
        <button type="button" onClick={() => compose()} className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-30 flex min-h-13 items-center gap-2 rounded-full bg-green px-5 font-medium text-white shadow-lg desk:right-[max(2rem,calc(50vw-520px))]">
          <Icon name="pen" size={18} />書く
        </button>
      )}
    </div>
  );
}
