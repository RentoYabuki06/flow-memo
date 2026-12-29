"use client";
import { useSyncExternalStore } from "react";

/**
 * 画面はすべて1つのHTMLの # 以降で切り替える。オフラインでも同じように動き、
 * 検索語などがサーバーへ送られることもない。
 */
export type Route = { view: string; id: string; params: URLSearchParams; hash: string; key: string };

/** anchor は画面の上端にあったメモ。高さが後から決まる一覧でも、同じ文章の位置に戻せる。 */
type Position = { y: number; limit: number; anchor?: { id: string; top: number } };
const positions = new Map<string, Position>();
const listeners = new Set<() => void>();
let current: Route | null = null;

function read(): Route {
  const hash = window.location.hash.replace(/^#\/?/, "");
  const [path = "", query = ""] = hash.split("?");
  const [view = "", id = ""] = path.split("/");
  const key = (window.history.state as { fmKey?: string } | null)?.fmKey ?? "root";
  return { view, id: decodeURIComponent(id), params: new URLSearchParams(query), hash, key };
}

let attached = false;
let lastState: object | null = null;

/** 目印のない履歴（初回や、URLを直接書き換えた移動）に目印を付ける。 */
function markEntry(): boolean {
  const state = window.history.state as { fmKey?: string } | null;
  if (state?.fmKey) return false;
  // Next.js は自分の情報がない履歴に戻ると再読み込みするため、直前の履歴から引き継ぐ
  window.history.replaceState({ ...lastState, ...state, fmKey: crypto.randomUUID() }, "");
  return true;
}

function get(): Route {
  if (!attached) {
    // 最初に読む時点から見張る。描画と購読のあいだに移動されても取りこぼさない
    attached = true;
    window.history.scrollRestoration = "manual";
    markEntry();
    lastState = window.history.state as object | null;
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", () => read().hash !== get().hash && update());
  }
  return (current ??= read());
}

function remember() {
  const key = get().key;
  let anchor: Position["anchor"];
  for (const el of document.querySelectorAll<HTMLElement>("article[data-memo]")) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= 60) continue;
    anchor = { id: el.dataset.memo!, top: r.top };
    break;
  }
  positions.set(key, { limit: positions.get(key)?.limit ?? 0, y: window.scrollY, anchor });
}

function update() {
  lastState = window.history.state as object | null;
  current = read();
  listeners.forEach((fn) => fn());
}

function restore(key: string) {
  const p = positions.get(key);
  let still = 0;
  let tries = 0;
  const step = () => {
    if (get().key !== key) return;
    const el = p?.y && p.anchor ? document.querySelector<HTMLElement>(`article[data-memo="${p.anchor.id}"]`) : null;
    const off = el ? el.getBoundingClientRect().top - p!.anchor!.top : (p?.y ?? 0) - window.scrollY;
    if (Math.abs(off) > 1) window.scrollBy(0, off);
    still = Math.abs(off) > 1 ? 0 : still + 1;
    if (still < 3 && ++tries < 20) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function onPop() {
  // この時点では画面はまだ移動前のまま
  remember();
  const fresh = markEntry();
  update();
  if (fresh) window.scrollTo(0, 0);
  else restore(get().key);
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

const SERVER: Route = { view: "", id: "", params: new URLSearchParams(), hash: "", key: "root" };

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, get, () => SERVER);
}

export function navigate(to: string, replace = false) {
  const url = `#/${to}`;
  if (replace) window.history.replaceState({ fmKey: get().key }, "", url);
  else {
    if (`#/${get().hash}` === url) return window.scrollTo(0, 0);
    remember();
    window.history.pushState({ fmKey: crypto.randomUUID() }, "", url);
  }
  update();
  if (!replace) window.scrollTo(0, 0);
}

export const listLimit = {
  get: (key: string) => positions.get(key)?.limit ?? 0,
  set: (key: string, limit: number) => positions.set(key, { y: 0, ...positions.get(key), limit }),
};

export const tagHref = (path: string) => `?${new URLSearchParams({ tag: path })}`;
export const dayHref = (day: string) => `?${new URLSearchParams({ from: day, to: day })}`;
