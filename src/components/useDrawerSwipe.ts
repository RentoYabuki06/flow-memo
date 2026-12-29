import { useEffect, type RefObject } from "react";

const SLOP = 10;

/** 横に動かす部品、文字入力、文字選択の操作は奪わない */
function ownsGesture(target: EventTarget | null): boolean {
  if (!window.getSelection()?.isCollapsed) return true;
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (el.matches("input, textarea, select")) return true;
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return el.tagName !== "DIALOG";
  }
  return false;
}

/** 画面の左半分から右へスワイプするとメニューが指について開き、左へスワイプすると閉じる。 */
export function useDrawerSwipe(drawer: RefObject<HTMLDialogElement | null>, enabled: boolean) {
  useEffect(() => {
    const d = drawer.current;
    if (!enabled || !d) return;
    let g: { x: number; y: number; opening: boolean; active: boolean; shown: number; lastX: number; lastT: number; v: number } | null = null;

    const place = (shown: number, animate: boolean) => {
      const smooth = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      d.style.animation = "none";
      d.style.transition = smooth ? "transform 0.16s ease-out" : "none";
      d.style.transform = shown === 1 ? "" : `translateX(${(shown - 1) * 100}%)`;
      d.style.setProperty("--drawer-shown", String(shown));
      return smooth;
    };
    const settle = (open: boolean) => {
      const smooth = place(open ? 1 : 0, true);
      if (!open) setTimeout(() => d.style.transform && d.close(), smooth ? 170 : 0);
    };
    const reset = () => ["animation", "transition", "transform", "--drawer-shown"].forEach((p) => d.style.removeProperty(p));

    const start = (e: TouchEvent) => {
      if (g?.active) settle(!g.opening);
      g = null;
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1.01 || ownsGesture(e.target)) return;
      if (!d.open && (t.clientX > window.innerWidth / 2 || document.querySelector("dialog[open], [aria-modal=true]"))) return;
      g = { x: t.clientX, y: t.clientY, opening: !d.open, active: false, shown: d.open ? 1 : 0, lastX: t.clientX, lastT: e.timeStamp, v: 0 };
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!g || !t) return;
      const dx = t.clientX - g.x;
      const dy = t.clientY - g.y;
      if (!g.active) {
        if (Math.hypot(dx, dy) < SLOP) return;
        const forward = g.opening ? dx > 0 : dx < 0;
        // 縦のスクロールと決まったものには触れない
        if (!forward || Math.abs(dx) < Math.abs(dy) * 1.5 || !e.cancelable) return void (g = null);
        g.active = true;
        if (g.opening) {
          place(0, false);
          d.showModal();
        }
      }
      e.preventDefault();
      g.shown = Math.min(1, Math.max(0, (g.opening ? 0 : 1) + dx / d.offsetWidth));
      g.v = (t.clientX - g.lastX) / Math.max(1, e.timeStamp - g.lastT);
      g.lastX = t.clientX;
      g.lastT = e.timeStamp;
      place(g.shown, false);
    };
    const end = (e: TouchEvent) => {
      if (g?.active) settle(e.type === "touchcancel" ? !g.opening : Math.abs(g.v) > 0.3 ? g.v > 0 : g.shown > 0.4);
      g = null;
    };

    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    d.addEventListener("close", reset);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
      d.removeEventListener("close", reset);
    };
  }, [drawer, enabled]);
}
