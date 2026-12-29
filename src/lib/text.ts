/** 本文の解析。描画・文字数・タグ・検索がすべてここを通るので、見え方と数え方がずれない。 */

const URL_RE = /https?:\/\/[^\s<>"'`「」『』（）【】、。]+/giu;
// 直前が英数字や / & # などなら、C# や URL の断片とみなしてタグにしない
const TAG_RE = /(?<![A-Za-z0-9０-９Ａ-Ｚａ-ｚ_/&#＃])[#＃]([\p{L}\p{N}\p{M}\p{Extended_Pictographic}\u200d\ufe0f_\-ー・/／]+)/gu;

export type TextRange = { start: number; end: number };
export type TagHit = TextRange & { path: string };

export function findUrls(text: string): (TextRange & { url: string })[] {
  const out: (TextRange & { url: string })[] = [];
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0].replace(/[.,!?;:*]+$/u, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.replace(/\)+$/, "");
    out.push({ start: m.index, end: m.index + url.length, url });
  }
  return out;
}

/** 表示用のタグ名。前後の / や重複した / を整える。 */
export function cleanTagPath(raw: string): string {
  return raw
    .replace(/^[#＃]/u, "")
    .replace(/／/gu, "/")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("/")
    .normalize("NFC");
}

/** 比較用のキー。全半角と大小の揺れを吸収する。 */
export function tagKey(path: string): string {
  return cleanTagPath(path).normalize("NFKC").toLowerCase();
}

export function isValidTagPath(raw: string): boolean {
  const path = cleanTagPath(raw);
  if (!path) return false;
  const hits = findTags(`#${path}`);
  return hits.length === 1 && hits[0]!.path === path && hits[0]!.end === path.length + 1;
}

export function findTags(text: string): TagHit[] {
  if (!/[#＃]/u.test(text)) return [];
  const urls = findUrls(text);
  const out: TagHit[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const start = m.index;
    if (urls.some((u) => start >= u.start && start < u.end)) continue;
    const raw = m[1]!.replace(/[/／]+$/u, "");
    const path = cleanTagPath(raw);
    if (!path || /^[\d０-９]+$/u.test(path)) continue; // 「#1」は番号であってタグではない
    out.push({ start, end: start + 1 + raw.length, path });
  }
  return out;
}

export function extractTags(text: string): string[] {
  const seen = new Map<string, string>();
  for (const t of findTags(text)) {
    const k = tagKey(t.path);
    if (!seen.has(k)) seen.set(k, t.path);
  }
  return [...seen.values()];
}

/** a/b/c → [a, a/b, a/b/c]。親タグでの絞り込みに使う。 */
export function tagAncestors(key: string): string[] {
  const parts = key.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** タグ部分だけを書き換える。子孫タグの先頭も変わる。通常の本文には触れない。 */
export function renameTagInText(text: string, from: string, to: string): string {
  const fromKey = tagKey(from);
  const target = cleanTagPath(to);
  const depth = fromKey.split("/").length;
  let out = "";
  let pos = 0;
  for (const t of findTags(text)) {
    const k = tagKey(t.path);
    if (k !== fromKey && !k.startsWith(`${fromKey}/`)) continue;
    const rest = t.path.split("/").slice(depth);
    out += text.slice(pos, t.start) + `#${[target, ...rest].join("/")}`;
    pos = t.end;
    // 直後の文字がタグに吸い込まれないようにする（元が末尾の / で終わる場合など）
    if (/^[/／]/u.test(text.slice(pos))) pos += 1;
  }
  return out + text.slice(pos);
}

export type Inline =
  | { type: "text"; text: string }
  | { type: "url"; text: string; href: string }
  | { type: "tag"; text: string; path: string }
  | { type: "bold"; children: Inline[] };

export type Block =
  | { type: "p"; lines: Inline[][] }
  | { type: "quote"; lines: Inline[][] }
  | { type: "ul"; items: Inline[][] }
  | { type: "ol"; start: number; items: Inline[][] };

/** http(s) だけを許可する。javascript: などは描画しない。 */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function parsePlain(text: string, base: number, tags: TagHit[], urls: ReturnType<typeof findUrls>): Inline[] {
  const end = base + text.length;
  const marks = [
    ...urls.map((u) => ({ s: u.start, e: u.end, url: u.url, path: "" })),
    ...tags.map((t) => ({ s: t.start, e: t.end, url: "", path: t.path })),
  ]
    .filter((m) => m.s >= base && m.e <= end)
    .sort((a, b) => a.s - b.s);
  const out: Inline[] = [];
  let pos = base;
  const push = (t: string) => t && out.push({ type: "text", text: t });
  for (const m of marks) {
    if (m.s < pos) continue;
    push(text.slice(pos - base, m.s - base));
    const raw = text.slice(m.s - base, m.e - base);
    if (m.path) out.push({ type: "tag", text: `#${m.path}`, path: m.path });
    else {
      const href = safeHref(m.url);
      if (href) out.push({ type: "url", text: raw, href });
      else push(raw);
    }
    pos = m.e;
  }
  push(text.slice(pos - base));
  return out;
}

export function parseInline(line: string): Inline[] {
  const tags = findTags(line);
  const urls = findUrls(line);
  const out: Inline[] = [];
  let pos = 0;
  for (const m of line.matchAll(/\*\*(?=\S)(.+?)(?<=\S)\*\*/gu)) {
    if (m.index < pos || urls.some((u) => m.index >= u.start && m.index < u.end)) continue;
    out.push(...parsePlain(line.slice(pos, m.index), pos, tags, urls));
    out.push({ type: "bold", children: parsePlain(m[1]!, m.index + 2, tags, urls) });
    pos = m.index + m[0].length;
  }
  out.push(...parsePlain(line.slice(pos), pos, tags, urls));
  return out;
}

export const UL_RE = /^[ \t\u3000]*[-*・][ \t\u3000]+(?=\S)/u;
export const OL_RE = /^[ \t\u3000]*(\d{1,3})[.．)）][ \t\u3000]+(?=\S)/u;
const QUOTE_RE = /^[>＞][ \t\u3000]?/u;

export function parseBody(body: string): Block[] {
  const blocks: Block[] = [];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const last = blocks[blocks.length - 1];
    const ol = OL_RE.exec(line);
    if (UL_RE.test(line)) {
      const item = parseInline(line.replace(UL_RE, ""));
      if (last?.type === "ul") last.items.push(item);
      else blocks.push({ type: "ul", items: [item] });
    } else if (ol) {
      const item = parseInline(line.slice(ol[0].length));
      if (last?.type === "ol") last.items.push(item);
      else blocks.push({ type: "ol", start: Number(ol[1]), items: [item] });
    } else if (QUOTE_RE.test(line)) {
      const item = parseInline(line.replace(QUOTE_RE, ""));
      if (last?.type === "quote") last.lines.push(item);
      else blocks.push({ type: "quote", lines: [item] });
    } else {
      const item = parseInline(line);
      if (last?.type === "p") last.lines.push(item);
      else blocks.push({ type: "p", lines: [item] });
    }
  }
  return blocks;
}

function inlineText(nodes: Inline[], withTags: boolean): string {
  let s = "";
  for (const n of nodes) {
    if (n.type === "bold") s += inlineText(n.children, withTags);
    else if (n.type !== "tag" || withTags) s += n.text;
  }
  return s;
}

/** 書式記号を外した表示テキスト。 */
export function displayText(body: string, withTags = true): string {
  return parseBody(body)
    .map((b) => (b.type === "ul" || b.type === "ol" ? b.items : b.lines).map((l) => inlineText(l, withTags)).join("\n"))
    .join("\n");
}

let segmenter: Intl.Segmenter | null = null;

/** 書記素（見た目の1文字）単位で数える。空白・改行・書式記号・タグは含めない。 */
export function countChars(body: string): number {
  const text = displayText(body, false).replace(/[\s\u200b\ufeff]+/gu, "");
  // 結合文字・サロゲート・制御的な文字がなければ、長さがそのまま文字数になる
  if (!/[\p{M}\p{Cf}\p{Cs}\p{Extended_Pictographic}\u{10000}-\u{10ffff}\u1100-\u11ff\uff9e\uff9f]/u.test(text)) return text.length;
  segmenter ??= new Intl.Segmenter("ja", { granularity: "grapheme" });
  let n = 0;
  for (const s of segmenter.segment(text)) if (s) n += 1;
  return n;
}

export function normalizeForSearch(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/** 正規化した語を元の文字列の範囲に戻して強調する。 */
export function highlightRanges(text: string, terms: string[]): TextRange[] {
  if (!terms.length || !text) return [];
  let norm = "";
  const map: number[] = [];
  let i = 0;
  // 結合文字はまとめて正規化する（「か」＋濁点など）
  for (const m of text.matchAll(/[\s\S][\p{M}\uff9e\uff9f]*/gu)) {
    const n = normalizeForSearch(m[0]);
    for (let k = 0; k < n.length; k++) map.push(i);
    norm += n;
    i += m[0].length;
  }
  map.push(text.length);
  const ranges: TextRange[] = [];
  for (const term of terms) {
    for (let at = norm.indexOf(term); at !== -1; at = norm.indexOf(term, at + term.length)) {
      const start = map[at]!;
      let e = at + term.length;
      while (e < map.length - 1 && map[e] === map[e - 1]) e++;
      ranges.push({ start, end: map[e]! });
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  const merged: TextRange[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/** 引用に添える抜粋。 */
export function excerpt(body: string, max = 140): string {
  const text = displayText(body).replace(/\s+/gu, " ").trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/** 長文を折りたたむ位置。折りたたみ不要なら null。 */
export function foldBody(body: string, maxChars = 320, maxLines = 10): string | null {
  const lines = body.split("\n");
  if (body.length <= maxChars * 1.25 && lines.length <= maxLines + 2) return null;
  let text = lines.slice(0, maxLines).join("\n");
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const stop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("\n"));
    text = stop > maxChars * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/[\ud800-\udbff]$/, "");
  }
  return `${text.trimEnd()}…`;
}
