export type Theme = "system" | "light" | "dark";
const KEY = "flow-memo:theme";

export function readTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

export function applyTheme() {
  const t = readTheme();
  document.documentElement.dataset.theme = t === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : t;
}

export function setTheme(t: Theme) {
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // 保存できない環境では、この画面を開いている間だけ反映する
  }
  applyTheme();
}
