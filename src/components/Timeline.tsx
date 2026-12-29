"use client";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatDay } from "@/lib/dates";
import { cleanTagPath, isValidTagPath, tagKey } from "@/lib/text";
import { EMPTY_FILTER, filterFromParams, filterToParams, isEmptyFilter, matcher, searchTerms } from "@/lib/search";
import { listLimit, navigate, tagHref, useRoute } from "@/lib/route";
import { pinnedFirst, type IndexedMemo } from "@/lib/store";
import type { Conflict, Draft, Filter, TagPin } from "@/lib/types";
import { useApp, useIndex, useLive } from "./context";
import { MemoCard } from "./Memo";
import { QUESTION_TAG } from "@/lib/tags";
import { Button, Confirm, Empty, field, Icon, IconButton, Link, Modal } from "./ui";

const PAGE = 30;

/** 下まで読むと次を足す一覧。 */
export function MemoList({ memos, terms, footer }: { memos: IndexedMemo[]; terms?: string[]; footer?: (m: IndexedMemo) => ReactNode }) {
  const { version } = useIndex();
  const { key, hash } = useRoute();
  const scope = `${key}|${hash}`;
  const [state, setState] = useState({ scope, limit: Math.max(PAGE, listLimit.get(key)) });
  const limit = state.scope === scope ? state.limit : PAGE;
  const end = useRef<HTMLDivElement>(null);
  const more = memos.length > limit;
  useEffect(() => {
    if (!more || !end.current) return;
    const io = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      listLimit.set(key, limit + PAGE);
      setState({ scope, limit: limit + PAGE });
    }, { rootMargin: "800px" });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, limit, scope, key]);
  return (
    <div className="flex flex-col gap-3">
      {memos.slice(0, limit).map((m) => <MemoCard key={m.id} memo={m} version={version} terms={terms} footer={footer?.(m)} />)}
      {more && <div ref={end} className="py-6 text-center text-xs text-sub">読み込み中…</div>}
    </div>
  );
}

function Chip({ children, label, onRemove }: { children: ReactNode; label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center rounded-full border border-line bg-card pl-3 text-sm">
      {children}
      <button type="button" aria-label={`条件を外す: ${label}`} onClick={onRemove} className="flex size-9 items-center justify-center text-sub hover:text-ink"><Icon name="close" size={14} /></button>
    </span>
  );
}

function TagInput({ label, onAdd }: { label: string; onAdd: (t: string) => void }) {
  const { index } = useIndex();
  const [v, setV] = useState("");
  const id = `tags-${label}`;
  const add = (raw: string) => {
    const t = cleanTagPath(raw);
    if (!t) return;
    onAdd(t);
    setV("");
  };
  return (
    <label className="block text-xs text-sub">
      {label}
      <input list={id} value={v} placeholder="タグ名" className={`mt-1 ${field}`} onBlur={() => add(v)}
        onChange={(e) => (index.tag(tagKey(e.target.value)) && !(e.nativeEvent as InputEvent).inputType?.startsWith("insert") ? add(e.target.value) : setV(e.target.value))}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          add(v);
        }} />
      <datalist id={id}>{index.tags().map((t) => <option key={t.key} value={t.path} />)}</datalist>
    </label>
  );
}

function SearchPanel({ filter, set, onClose }: { filter: Filter; set: (f: Filter) => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    window.addEventListener("flow-memo:search", focus);
    return () => window.removeEventListener("flow-memo:search", focus);
  }, []);
  return (
    <div role="search" className="rounded-[10px] border border-line bg-card p-2 focus-within:border-green">
      <div className="flex items-center gap-1">
        <span className="pl-2 text-sub"><Icon name="search" size={18} /></span>
        <input ref={input} type="search" value={filter.text} onChange={(e) => set({ ...filter, text: e.target.value })} aria-label="本文とタグを検索" placeholder="本文とタグを検索（空白で区切ると AND）" enterKeyHint="search"
          onKeyDown={(e) => e.key === "Escape" && !e.nativeEvent.isComposing && (e.preventDefault(), onClose())}
          className="min-h-11 min-w-0 flex-1 bg-transparent px-1 text-base outline-none [&::-webkit-search-cancel-button]:hidden" />
        <Button className="border-none px-3" aria-expanded={more} onClick={() => setMore(!more)}>条件</Button>
        <IconButton icon="close" label="検索を閉じる" onClick={onClose} />
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-3 border-t border-line p-2 pt-3">
          <label className="text-xs text-sub">この日から<input type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => set({ ...filter, from: e.target.value })} className={`mt-1 min-w-0 ${field}`} /></label>
          <label className="text-xs text-sub">この日まで<input type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => set({ ...filter, to: e.target.value })} className={`mt-1 min-w-0 ${field}`} /></label>
          <TagInput label="このタグを含む" onAdd={(t) => set({ ...filter, tags: [...filter.tags.filter((x) => x !== t), t] })} />
          <TagInput label="このタグを除く" onAdd={(t) => set({ ...filter, notTags: [...filter.notTags.filter((x) => x !== t), t] })} />
          <label className="text-xs text-sub">画像
            <select value={filter.image} onChange={(e) => set({ ...filter, image: e.target.value as Filter["image"] })} className={`mt-1 ${field}`}>
              <option value="">指定しない</option><option value="yes">あり</option><option value="no">なし</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

function RenameTag({ path, onClose }: { path: string; onClose: () => void }) {
  const { repo, toast } = useApp();
  const [name, setName] = useState(path);
  const [error, setError] = useState("");
  const target = cleanTagPath(name);
  const merges = tagKey(target) !== tagKey(path) && !!repo.index.tag(tagKey(target));
  const submit = async () => {
    if (!isValidTagPath(name)) return setError("空白や記号（# など）は使えません。階層は / で区切ります。");
    try {
      const n = await repo.renameTag(path, target);
      toast(`${n}件のメモのタグを変更しました`);
      navigate(tagHref(target), true);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "変更できませんでした。");
    }
  };
  return (
    <Modal title="タグの名前を変える" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="text-xs text-sub">新しい名前<input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={`mt-1 ${field}`} /></label>
        <p className="mt-2 text-xs leading-relaxed text-sub">下の階層のタグも一緒に変わります。本文のタグ以外の文字は変わりません。</p>
        {merges && <p className="mt-2 text-sm">同じ名前のタグがすでにあります。変更すると1つにまとまります。</p>}
        {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>やめる</Button><Button type="submit" kind="primary" disabled={!target || target === path}>変更</Button></div>
      </form>
    </Modal>
  );
}

function KeptDrafts() {
  const { repo, toast } = useApp();
  const drafts = useLive((r) => r.keptDrafts(), [] as Draft[]);
  const [drop, setDrop] = useState<Draft | null>(null);
  return (
    <>
      {drafts.map((d) => (
        <div key={d.key} className="rounded-[10px] border border-line bg-card px-4 py-3 text-sm">
          <p className="text-xs text-sub">別の画面で書きかけだった文章があります</p>
          <p className="my-2 line-clamp-3 [overflow-wrap:anywhere]">{d.body || "（画像）"}</p>
          <div className="flex gap-2">
            <Button onClick={() => void repo.saveNew(d).then(() => toast("メモとして保存しました"), () => toast("保存できませんでした"))}>メモとして保存</Button>
            <Button kind="danger" onClick={() => setDrop(d)}>破棄</Button>
          </div>
        </div>
      ))}
      {drop && <Confirm title="書きかけを破棄しますか？" action="破棄" onClose={() => setDrop(null)} onConfirm={() => void repo.discardDraft(drop.key)}><p>この文章は元に戻せません。</p></Confirm>}
    </>
  );
}

/** 一覧の上に出す知らせ。何もなければ何も出さない。 */
export function Notices() {
  const conflicts = useLive((r) => r.conflicts(), [] as Conflict[]);
  return (
    <>
      {conflicts.length > 0 && (
        <Link to="conflicts" className="flex min-h-11 items-center justify-between rounded-[10px] border border-line bg-card px-4 py-2 text-sm hover:border-green">
          <span>別の端末の変更と重なったメモが{conflicts.length}件あります</span><span className="text-green-ink">比べる</span>
        </Link>
      )}
      <KeptDrafts />
    </>
  );
}

export function useHomeFilter(): Filter {
  const route = useRoute();
  return useMemo(() => filterFromParams(route.params), [route]);
}

export function Timeline({ searching, setSearching }: { searching: boolean; setSearching: (v: boolean) => void }) {
  const { repo, compose } = useApp();
  const { index, version } = useIndex();
  const filter = useHomeFilter();
  const [rename, setRename] = useState(false);
  const pins = useLive((r) => r.pinnedTags(), [] as TagPin[]);
  const deferred = useDeferredValue(filter);
  const set = (f: Filter) => navigate(isEmptyFilter(f) && !f.text ? "" : `?${filterToParams({ ...f, text: f.text.trimStart() })}`, true);
  const empty = isEmptyFilter(filter);
  const list = useMemo(() => {
    const all = index.active();
    return isEmptyFilter(deferred) ? pinnedFirst(all) : all.filter(matcher(deferred));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, version, deferred]);
  const terms = useMemo(() => searchTerms(deferred.text), [deferred.text]);
  const chars = useMemo(() => (empty ? 0 : list.reduce((n, m) => n + m.chars, 0)), [empty, list]);
  const tag = filter.tags.length === 1 ? index.tag(tagKey(filter.tags[0]!)) : undefined;
  const pinned = !!tag && pins.some((p) => p.key === tag.key);
  const day = filter.from && filter.from === filter.to ? filter.from : "";
  const questions = tag?.key === QUESTION_TAG || tag?.key.startsWith(`${QUESTION_TAG}/`);
  return (
    <>
      {searching && <SearchPanel filter={filter} set={set} onClose={() => { setSearching(false); if (filter.text) set({ ...filter, text: "" }); }} />}
      {!empty && (
        <div className="flex flex-wrap items-center gap-2">
          {searchTerms(filter.text).length > 0 && <Chip label="検索語" onRemove={() => set({ ...filter, text: "" })}>「{filter.text.trim()}」</Chip>}
          {filter.tags.map((t) => <Chip key={t} label={`#${t}`} onRemove={() => set({ ...filter, tags: filter.tags.filter((x) => x !== t) })}>#{t}</Chip>)}
          {filter.notTags.map((t) => <Chip key={t} label={`#${t}を除く`} onRemove={() => set({ ...filter, notTags: filter.notTags.filter((x) => x !== t) })}>#{t} を除く</Chip>)}
          {day ? <Chip label="日付" onRemove={() => set({ ...filter, from: "", to: "" })}>{formatDay(day)}</Chip> : (
            <>
              {filter.from && <Chip label="開始日" onRemove={() => set({ ...filter, from: "" })}>{formatDay(filter.from)} から</Chip>}
              {filter.to && <Chip label="終了日" onRemove={() => set({ ...filter, to: "" })}>{formatDay(filter.to)} まで</Chip>}
            </>
          )}
          {filter.image && <Chip label="画像" onRemove={() => set({ ...filter, image: "" })}>画像{filter.image === "yes" ? "あり" : "なし"}</Chip>}
          {filter.untagged && <Chip label="タグなし" onRemove={() => set({ ...filter, untagged: false })}>タグなし</Chip>}
          <button type="button" onClick={() => { setSearching(false); set(EMPTY_FILTER); }} className="min-h-11 px-2 text-sm text-green-ink hover:underline">すべて解除</button>
          <span className="ml-auto text-xs text-sub" data-testid="result-count" role="status">{list.length.toLocaleString()}件・{chars.toLocaleString()}文字</span>
        </div>
      )}
      {tag && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void repo.setTagPinned(tag.path, !pinned)}><Icon name="pin" size={16} />{pinned ? "タグの固定を外す" : "タグを固定"}</Button>
          <Button onClick={() => setRename(true)}>名前を変える</Button>
        </div>
      )}
      {rename && tag && <RenameTag path={tag.path} onClose={() => setRename(false)} />}
      {list.length ? (
        <MemoList memos={list} terms={terms} footer={questions ? (m) => <Button className="mt-3" onClick={() => compose(m)}><Icon name="pen" size={16} />この問いで書く</Button> : undefined} />
      ) : empty ? (
        <Empty>書いたものは、ここに新しい順で並びます。</Empty>
      ) : (
        <Empty>{day ? "この日の記録はありません。" : filter.tags[0] === QUESTION_TAG && filter.tags.length === 1 && !filter.text ? "考えたいことを書き、入力欄の「？」を押して保存すると、ここに集まります。" : "条件に合うメモはありません。"}</Empty>
      )}
    </>
  );
}
