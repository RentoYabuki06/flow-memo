import type { Filter } from "./types";
import type { IndexedMemo } from "./store";
import { normalizeForSearch, tagKey } from "./text";

export const EMPTY_FILTER: Filter = { text: "", tags: [], notTags: [], from: "", to: "", image: "", untagged: false };

export function searchTerms(text: string): string[] {
  return normalizeForSearch(text).split(/\s+/u).filter(Boolean);
}

export function isEmptyFilter(f: Filter): boolean {
  return !searchTerms(f.text).length && !f.tags.length && !f.notTags.length && !f.from && !f.to && !f.image && !f.untagged;
}

/** 条件はすべて AND。親タグは子孫のタグを含む。 */
export function matcher(f: Filter): (m: IndexedMemo) => boolean {
  const terms = searchTerms(f.text);
  const tags = f.tags.map(tagKey);
  const not = f.notTags.map(tagKey);
  return (m) => {
    if (f.from && m.day < f.from) return false;
    if (f.to && m.day > f.to) return false;
    if (f.untagged && m.tags.length) return false;
    if (f.image && m.attachmentIds.length > 0 !== (f.image === "yes")) return false;
    for (const t of tags) if (!m.tagKeys.has(t)) return false;
    for (const t of not) if (m.tagKeys.has(t)) return false;
    for (const t of terms) if (!m.search.includes(t)) return false;
    return true;
  };
}

export function filterToParams(f: Filter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.text.trim()) p.set("q", f.text);
  f.tags.forEach((t) => p.append("tag", t));
  f.notTags.forEach((t) => p.append("not", t));
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.image) p.set("image", f.image);
  if (f.untagged) p.set("untagged", "1");
  return p;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function filterFromParams(p: URLSearchParams): Filter {
  const day = (k: string) => (DAY.test(p.get(k) ?? "") ? p.get(k)! : "");
  const image = p.get("image");
  return {
    text: p.get("q") ?? "",
    tags: p.getAll("tag"),
    notTags: p.getAll("not"),
    from: day("from"),
    to: day("to"),
    image: image === "yes" || image === "no" ? image : "",
    untagged: p.get("untagged") === "1",
  };
}
