import type { IndexedMemo } from "./store";

/** 漢字・カタカナ・英数を含む2文字組。助詞などひらがなだけの組は手がかりにならないので除く。 */
function bigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (const run of text.match(/[\p{L}\p{N}ー]+/gu) ?? []) {
    for (let i = 0; i + 1 < run.length; i++) {
      const g = run.slice(i, i + 2);
      if (!/^[\u3040-\u309f]{2}$/u.test(g)) out.add(g);
    }
  }
  return out;
}

const pause = () => new Promise<void>((r) => setTimeout(r));

/**
 * 共通タグと、本文の2文字組の珍しさで重み付けした類似度で選ぶ。端末内だけで計算する。
 * 関連が薄いものは返さない。
 */
export async function findRelated(target: IndexedMemo, all: IndexedMemo[], limit = 5, signal?: AbortSignal): Promise<IndexedMemo[]> {
  const source = bigrams(target.search);
  const linked = new Set([target.id, ...target.quotes.map((q) => q.id)]);
  const df = new Map<string, number>();
  const tagDf = new Map<string, number>();
  const hits: { memo: IndexedMemo; grams: string[]; tags: string[] }[] = [];
  for (let i = 0; i < all.length; i++) {
    if (i % 1000 === 999) {
      await pause();
      if (signal?.aborted) return [];
    }
    const memo = all[i]!;
    const seen = new Set<string>();
    const s = memo.search;
    for (let k = 0; k + 1 < s.length; k++) {
      const g = s.slice(k, k + 2);
      if (source.has(g)) seen.add(g);
    }
    seen.forEach((g) => df.set(g, (df.get(g) ?? 0) + 1));
    const tags = [...target.tagKeys].filter((t) => memo.tagKeys.has(t));
    tags.forEach((t) => tagDf.set(t, (tagDf.get(t) ?? 0) + 1));
    if (!linked.has(memo.id) && !memo.quotes.some((q) => q.id === target.id) && (seen.size || tags.length))
      hits.push({ memo, grams: [...seen], tags });
  }
  const idf = (n: number) => Math.log((all.length + 1) / n);
  let norm = 0;
  source.forEach((g) => (norm += idf(df.get(g) ?? 1)));
  let tagNorm = 0;
  target.tagKeys.forEach((t) => (tagNorm += idf(tagDf.get(t) ?? 1)));
  return hits
    .map((h) => {
      const text = norm ? h.grams.reduce((s, g) => s + idf(df.get(g)!), 0) / norm : 0;
      const tag = tagNorm ? h.tags.reduce((s, t) => s + idf(tagDf.get(t)!), 0) / tagNorm : 0;
      const enough = h.grams.length >= 3 ? text : 0;
      return { memo: h.memo, score: enough + tag * 0.35 };
    })
    .filter((h) => h.score >= 0.18)
    .sort((a, b) => b.score - a.score || b.memo.createdAt - a.memo.createdAt)
    .slice(0, limit)
    .map((h) => h.memo);
}
