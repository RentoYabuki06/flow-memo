"use client";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { checkImage, IMAGE_TYPES, MAX_IMAGES } from "@/lib/images";
import { continueList, cycleList, findTrigger, toggleBold, toggleQuestion, type Edit, type Trigger } from "@/lib/edit";
import { canSave, emptyDraft, newId, quoteFrom, type Repo } from "@/lib/repo";
import { QUESTION_TAG } from "@/lib/tags";
import { countChars, extractTags, normalizeForSearch, tagKey } from "@/lib/text";
import { formatDateTime } from "@/lib/dates";
import type { Draft, Memo, Quote } from "@/lib/types";
import { flushers, useApp, useDesktop, useImageUrl, useIndex } from "./context";
import { Button, Icon, IconButton } from "./ui";

// ---- 下書きの控え ----
// 画面を閉じる瞬間は IndexedDB への書き込みが間に合わないことがあるため、同期的に書ける場所にも控えておく

const mirrorKey = (repo: Repo, key: string) => `flow-memo:draft:${repo.db.name}:${key}`;

function readMirror(repo: Repo, key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(mirrorKey(repo, key)) ?? "null") as Draft | null;
    return d && typeof d.body === "string" && Array.isArray(d.quotes) && Array.isArray(d.attachmentIds) ? d : null;
  } catch {
    return null;
  }
}
function writeMirror(repo: Repo, d: Draft | null, key: string) {
  try {
    if (d) localStorage.setItem(mirrorKey(repo, key), JSON.stringify(d));
    else localStorage.removeItem(mirrorKey(repo, key));
  } catch {
    // 容量不足などで控えを書けなくても、本来の下書き保存は続ける
  }
}

export type LoadedDraft = { draft: Draft; storedAt: number };

export async function loadDraft(repo: Repo, key: string, base?: Memo): Promise<LoadedDraft> {
  const stored = await repo.loadDraft(key);
  const mirror = readMirror(repo, key);
  const storedAt = stored?.updatedAt ?? 0;
  if (mirror && mirror.updatedAt > storedAt && !(key === "new" && (await repo.db.memos.get(mirror.memoId)))) return { draft: mirror, storedAt };
  if (stored) return { draft: stored, storedAt };
  const draft = emptyDraft(key);
  if (base) Object.assign(draft, { memoId: base.id, body: base.body, quotes: base.quotes, attachmentIds: base.attachmentIds, baseBody: base.body });
  return { draft, storedAt };
}

// ----

function DraftThumb({ id, onRemove }: { id: string; onRemove: () => void }) {
  const url = useImageUrl(id);
  return (
    <div className="relative size-20 overflow-hidden rounded-lg border border-line bg-hover">
      {url && <img src={url} alt="添付する画像" className="size-full object-cover" />}
      <button type="button" aria-label="画像を外す" onClick={onRemove} className="absolute top-0 right-0 flex size-11 items-start justify-end p-1">
        <span className="rounded-full bg-black/65 p-1 text-white"><Icon name="close" size={14} /></span>
      </button>
    </div>
  );
}

/** キーボードで入力欄が縮んだあとも、カーソルの行が見えるところまで動かす。 */
function revealCaret(el: HTMLTextAreaElement) {
  const css = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const k of ["font", "lineHeight", "letterSpacing", "padding", "overflowWrap", "boxSizing"] as const) copy.style[k] = css[k];
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", width: `${el.clientWidth}px` });
  copy.textContent = `${el.value.slice(0, el.selectionEnd)}\u200b`;
  document.body.append(copy);
  const bottom = copy.offsetHeight;
  copy.remove();
  if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
}

export type EditorHandle = { open: (quote?: Quote) => void };

type Props = {
  initial: LoadedDraft;
  onSaved: (id: string) => void;
  onCancel?: () => void;
  onOverlay?: (open: boolean) => void;
  startOpen?: boolean;
  ref?: Ref<EditorHandle>;
};

export function Editor({ initial, onSaved, onCancel, onOverlay, startOpen = false, ref }: Props) {
  const { repo, toast } = useApp();
  const { index, version } = useIndex();
  const desktop = useDesktop();
  const editing = initial.draft.key !== "new";
  const [body, setBody] = useState(initial.draft.body);
  const [quotes, setQuotes] = useState(initial.draft.quotes);
  const [images, setImages] = useState(initial.draft.attachmentIds);
  const [overlay, setOverlayState] = useState(startOpen);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; retry: "save" | "draft" } | null>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [picked, setPicked] = useState(-1);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [holder, setHolder] = useState(0);

  // ---- 下書きの自動保存 ----
  const draft = useRef(initial.draft);
  const seen = useRef(initial.storedAt);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const busy = useRef(false);

  const persist = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      const d = draft.current;
      try {
        const unchanged = editing && d.body === d.baseBody && d.attachmentIds === initial.draft.attachmentIds && d.quotes === initial.draft.quotes;
        if (unchanged || (!d.body && !d.quotes.length && !d.attachmentIds.length)) {
          await repo.discardDraft(d.key);
          seen.current = 0;
        } else {
          const saved = await repo.saveDraft(d, seen.current);
          seen.current = saved.updatedAt;
          if (draft.current.memoId === d.memoId) draft.current = { ...draft.current, memoId: saved.memoId };
        }
        if (!dirty.current) writeMirror(repo, null, d.key);
        setError((e) => (e?.retry === "draft" ? null : e));
      } catch {
        dirty.current = true;
        writeMirror(repo, { ...draft.current, updatedAt: Date.now() }, d.key);
        setError({ text: "下書きを端末に保存できませんでした。文章はこの画面に残っています。", retry: "draft" });
      }
    });
    return chain.current;
  }, [repo, editing, initial]);

  const change = useCallback((patch: Partial<Pick<Draft, "body" | "quotes" | "attachmentIds">>) => {
    draft.current = { ...draft.current, ...patch };
    dirty.current = true;
    if (patch.body !== undefined) setBody(patch.body);
    if (patch.quotes) setQuotes(patch.quotes);
    if (patch.attachmentIds) setImages(patch.attachmentIds);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(), 400);
  }, [persist]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== "hidden" || !dirty.current) return;
      writeMirror(repo, { ...draft.current, updatedAt: Date.now() }, draft.current.key);
      void persist();
    };
    const leave = () => {
      if (dirty.current) writeMirror(repo, { ...draft.current, updatedAt: Date.now() }, draft.current.key);
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    flushers.add(persist);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      flushers.delete(persist);
      leave();
      void persist();
    };
  }, [repo, persist]);

  // ---- 開閉 ----
  const setOverlay = useCallback((open: boolean) => {
    if (open) setHolder(box.current?.offsetHeight ?? 0);
    setOverlayState(open);
    onOverlay?.(open);
  }, [onOverlay]);

  useImperativeHandle(ref, () => ({
    open(quote) {
      if (quote && !draft.current.quotes.some((q) => q.id === quote.id && (q.id || q.text === quote.text))) change({ quotes: [...draft.current.quotes, quote] });
      setOverlay(true);
      const el = area.current;
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(el.value.length, el.value.length);
    },
  }));

  useEffect(() => {
    if (startOpen || editing) {
      const el = area.current;
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(el.value.length, el.value.length);
    }
  }, [startOpen, editing]);

  const close = () => {
    setOverlay(false);
    setTrigger(null);
    if (!desktop) area.current?.blur();
    void persist();
  };

  // 高さを本文に合わせる。重ねて開いているときは画面側に合わせる
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    if (overlay) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.6)}px`;
  }, [body, overlay]);

  // キーボードを除いた見える範囲に入力欄を収める
  useEffect(() => {
    if (!overlay) return;
    const vv = window.visualViewport;
    const fit = () => {
      const el = box.current;
      if (!el || !vv) return;
      el.style.setProperty("--vv-h", `${vv.height}px`);
      el.style.setProperty("--vv-top", `${vv.offsetTop}px`);
      if (area.current && document.activeElement === area.current) revealCaret(area.current);
    };
    fit();
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      root.style.overflow = before;
    };
  }, [overlay]);

  // ---- 編集操作 ----
  const composedAt = useRef(0);

  const apply = (e: Edit) => {
    const el = area.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(e.from, e.to);
    // execCommand なら ⌘Z で戻せる。使えない環境では直接書き換える
    const ok = e.insert ? document.execCommand("insertText", false, e.insert) : e.from === e.to || document.execCommand("delete");
    if (!ok) {
      el.setRangeText(e.insert, e.from, e.to, "end");
      change({ body: el.value });
    }
    el.setSelectionRange(e.selStart, e.selEnd);
    look();
  };

  const look = () => {
    const el = area.current!;
    const t = el.selectionStart === el.selectionEnd ? findTrigger(el.value, el.selectionStart) : null;
    // 選択位置の通知だけで候補の選択を取り消さない
    if (t?.from === trigger?.from && t?.query === trigger?.query && t?.kind === trigger?.kind) return;
    setTrigger(t);
    setPicked(-1);
  };

  const suggestions = useMemo(() => {
    if (!trigger) return [];
    if (trigger.kind === "tag") {
      const q = tagKey(trigger.query);
      return index
        .tags()
        .filter((t) => t.key !== q && t.key.includes(q))
        .sort((a, b) => Number(b.key.startsWith(q)) - Number(a.key.startsWith(q)) || b.count - a.count)
        .slice(0, 6)
        .map((t) => ({ id: t.key, label: `#${t.path}`, note: `${t.count}`, tag: t.path, memo: null as Memo | null }));
    }
    const q = normalizeForSearch(trigger.query);
    const out = [];
    for (const m of index.active()) {
      if ((editing && m.id === initial.draft.memoId) || !m.search.includes(q)) continue;
      out.push({ id: m.id, label: quoteFrom(m).text, note: formatDateTime(m.createdAt, index.tz).slice(0, 10), tag: "", memo: m as Memo | null });
      if (out.length === 6) break;
    }
    return out;
    // index は中身が書き換わるため、version で更新を検出する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger, index, version, initial, editing]);

  const choose = (i: number) => {
    const s = suggestions[i];
    if (!s || !trigger) return;
    if (s.memo) {
      const q = quoteFrom(s.memo);
      if (!draft.current.quotes.some((x) => x.id === q.id)) change({ quotes: [...draft.current.quotes, q] });
      apply({ from: trigger.from, to: trigger.to, insert: "", selStart: trigger.from, selEnd: trigger.from });
    } else {
      const insert = `#${s.tag} `;
      apply({ from: trigger.from, to: trigger.to, insert, selStart: trigger.from + insert.length, selEnd: trigger.from + insert.length });
    }
    setTrigger(null);
  };

  const save = async () => {
    if (busy.current || !canSave(draft.current.body, draft.current.attachmentIds)) return;
    busy.current = true;
    setSaving(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      await chain.current;
      const d = draft.current;
      let id = d.memoId;
      if (editing) {
        if (await repo.saveEdit(d)) toast("編集中に別の画面か端末で変更されていました。そちらの内容は編集履歴にあります。");
      } else id = await repo.saveNew(d);
      dirty.current = false;
      writeMirror(repo, null, d.key);
      setError(null);
      if (!editing) {
        // 保存している間に打った続きは、次の下書きとして残す
        const now = draft.current;
        const rest = now.body !== d.body && now.body.startsWith(d.body) ? now.body.slice(d.body.length) : "";
        draft.current = emptyDraft();
        seen.current = 0;
        setBody(rest);
        setQuotes([]);
        setImages([]);
        if (rest) change({ body: rest });
      }
      setTrigger(null);
      if (overlay) setOverlay(false);
      if (!desktop) area.current?.blur();
      else if (!editing) area.current?.focus({ preventScroll: true });
      onSaved(id);
      void navigator.storage?.persist?.();
    } catch {
      dirty.current = true;
      writeMirror(repo, { ...draft.current, updatedAt: Date.now() }, draft.current.key);
      setError({ text: "端末に保存できませんでした。文章はこの画面に残っています。", retry: "save" });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 変換中と確定直後のキーは、改行にも送信にも候補選択にも使わない
    if (e.nativeEvent.isComposing || e.keyCode === 229 || performance.now() - composedAt.current < 40) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter" && mod) {
      e.preventDefault();
      if (!e.repeat) void save();
      return;
    }
    if (mod && e.key.toLowerCase() === "b") {
      e.preventDefault();
      apply(toggleBold(body, e.currentTarget.selectionStart, e.currentTarget.selectionEnd));
      return;
    }
    if (trigger && suggestions.length) {
      const n = suggestions.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setPicked((p) => (e.key === "ArrowDown" ? (p + 1) % n : (p <= 0 ? n : p) - 1));
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && picked >= 0)) {
        e.preventDefault();
        choose(Math.max(picked, 0));
        return;
      }
    }
    if (e.key === "Escape") {
      if (trigger) setTrigger(null);
      else if (overlay) close();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
      const next = continueList(body, e.currentTarget.selectionStart);
      if (next) {
        e.preventDefault();
        apply(next);
      }
    }
  };

  const addFiles = async (files: File[]) => {
    for (const f of files) {
      if (draft.current.attachmentIds.length >= MAX_IMAGES) return toast(`画像は1つのメモに${MAX_IMAGES}枚までです。`);
      try {
        const img = await checkImage(f);
        const id = newId();
        await repo.addDraftImage({ id, memoId: draft.current.memoId, draftKey: draft.current.key, createdAt: Date.now(), ...img });
        change({ attachmentIds: [...draft.current.attachmentIds, id] });
      } catch (e) {
        toast(e instanceof Error && !("code" in e) ? e.message : "画像を端末に保存できませんでした。");
      }
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      toast("本文をコピーしました");
    } catch {
      area.current?.select();
      toast("自動でコピーできませんでした。選択した本文をコピーしてください。");
    }
  };

  const insertMark = (mark: string) => {
    const el = area.current!;
    const { selectionStart: from, selectionEnd: to } = el;
    const pad = /[A-Za-z0-9０-９]$/u.test(body.slice(0, from)) ? " " : "";
    const at = from + pad.length + mark.length;
    apply({ from, to, insert: pad + mark, selStart: at, selEnd: at });
  };
  const chars = useMemo(() => countChars(body), [body]);
  const isQuestion = useMemo(() => extractTags(body).some((t) => tagKey(t) === QUESTION_TAG), [body]);
  const savable = canSave(body, images) && !saving;
  // ツールバーを押しても入力欄のフォーカスとキーボードを保つ
  const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();

  return (
    <>
      {overlay && <div style={{ height: holder }} aria-hidden />}
      <div
        ref={box}
        role={overlay ? "dialog" : undefined}
        aria-modal={overlay || undefined}
        aria-label={overlay ? (editing ? "メモを編集" : "メモを書く") : undefined}
        onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          void addFiles([...e.dataTransfer.files]);
        }}
        className={
          overlay
            ? "fixed inset-x-0 top-[var(--vv-top,0px)] z-40 flex h-[var(--vv-h,100dvh)] justify-center bg-card pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
            : "rounded-[10px] border border-line bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] focus-within:border-green"
        }
      >
        <div className={`flex w-full min-w-0 flex-col ${overlay ? "max-w-3xl" : ""}`}>
          {overlay && (
            <div className="flex items-center justify-between px-1 desk:pt-4">
              <button type="button" onClick={close} className="min-h-11 rounded-lg px-3 text-sm text-sub hover:text-ink">閉じる</button>
              <span className="text-xs text-sub">{editing ? "編集" : "書きかけは自動で残ります"}</span>
              <span className="w-16" />
            </div>
          )}
          {quotes.length > 0 && (
            <ul className={`flex shrink-0 flex-col gap-1.5 overflow-y-auto px-4 pt-3 ${overlay ? "max-h-[30%]" : ""}`}>
              {quotes.map((q, i) => (
                <li key={`${q.id}${i}`} className="flex items-start gap-1 rounded-md border-l-3 border-line bg-bg py-0.5 pl-3 text-sm text-sub">
                  <span className="line-clamp-2 min-w-0 flex-1 py-2 [overflow-wrap:anywhere]">{q.text}</span>
                  <IconButton icon="close" size={16} label="引用を外す" onClick={() => change({ quotes: quotes.filter((_, k) => k !== i) })} />
                </li>
              ))}
            </ul>
          )}
          <textarea
            ref={area}
            value={body}
            rows={4}
            aria-label="本文"
            placeholder="今、何を考えてる？"
            enterKeyHint="enter"
            onChange={(e) => {
              change({ body: e.target.value });
              look();
            }}
            onSelect={() => trigger && look()}
            onFocus={() => !desktop && !overlay && setOverlay(true)}
            onBlur={() => setTrigger(null)}
            onKeyDown={onKeyDown}
            onCompositionEnd={() => (composedAt.current = performance.now())}
            onPaste={(e) => {
              const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
              if (!files.length || e.clipboardData.types.includes("text/plain")) return;
              e.preventDefault();
              void addFiles(files);
            }}
            className={`prose-ja block w-full resize-none bg-transparent px-4 pt-3 pb-2 placeholder:text-sub ${overlay ? "min-h-16 flex-1 desk:text-[1.0625rem]" : "min-h-[7.5rem]"}`}
          />
          {trigger && suggestions.length > 0 && (
            <ul role="listbox" aria-label={trigger.kind === "tag" ? "タグの候補" : "引用するメモの候補"} className="mx-3 mb-2 max-h-56 shrink-0 overflow-y-auto rounded-lg border border-line bg-bg">
              {suggestions.map((s, i) => (
                <li key={s.id} role="option" aria-selected={i === picked}>
                  <button type="button" tabIndex={-1} onPointerDown={keep} onMouseDown={keep} onClick={() => choose(i)} className={`flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm hover:bg-hover ${i === picked ? "bg-green-soft text-green-ink" : ""}`}>
                    <span className="min-w-0 flex-1 truncate">{s.label}</span>
                    <span className="text-xs text-sub">{s.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {images.length > 0 && (
            <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-2">
              {images.map((id) => <DraftThumb key={id} id={id} onRemove={() => change({ attachmentIds: images.filter((x) => x !== id) })} />)}
            </div>
          )}
          {error && (
            <div role="alert" className="mx-3 mb-2 shrink-0 rounded-lg border border-danger/40 px-3 py-2 text-sm">
              <p className="text-danger">{error.text}</p>
              <div className="mt-2 flex gap-2">
                <Button onClick={() => void (error.retry === "save" ? save() : persist())}>再試行</Button>
                <Button onClick={() => void copy()}>本文をコピー</Button>
              </div>
            </div>
          )}
          <div className={`flex shrink-0 flex-wrap items-center border-t border-line px-1 py-1 desk:px-2 ${overlay ? "pb-[max(0.25rem,env(safe-area-inset-bottom))] desk:mb-6" : ""}`} onMouseDown={(e) => (e.target as HTMLElement).closest("button") && keep(e)}>
            <IconButton icon="tag" label="タグ" className="max-desk:w-9" onClick={() => insertMark("#")} />
            <IconButton icon="list" label="リスト（もう一度押すと番号付き）" className="max-desk:w-9" onClick={() => apply(cycleList(body, area.current!.selectionStart, area.current!.selectionEnd))} />
            <IconButton icon="bold" label="太字" className="max-desk:w-9" onClick={() => apply(toggleBold(body, area.current!.selectionStart, area.current!.selectionEnd))} />
            <IconButton icon="quote" label="メモを引用" className="max-desk:w-9" onClick={() => insertMark("@")} />
            <IconButton icon="question" label="考えたいこと（#問い）にする" className={`max-desk:w-9 ${isQuestion ? "text-green-ink" : ""}`} aria-pressed={isQuestion} onClick={() => apply(toggleQuestion(body, area.current!.selectionStart))} />
            <IconButton icon="image" label="画像" className="max-desk:w-9" onClick={() => file.current?.click()} />
            <input ref={file} type="file" accept={IMAGE_TYPES.join()} multiple hidden onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <span className="ml-auto px-1 text-xs whitespace-nowrap text-sub desk:px-2" aria-label={`${chars}文字`}>{chars.toLocaleString()}<span className="max-[359px]:hidden">文字</span></span>
            {desktop && <IconButton icon={overlay ? "shrink" : "expand"} label={overlay ? "集中モードを終える" : "集中モード"} onClick={() => (overlay ? setOverlay(false) : setOverlay(true))} />}
            {onCancel && !overlay && <Button className="mr-2 border-none px-3" onClick={onCancel}>やめる</Button>}
            <Button kind="primary" disabled={!savable} onClick={() => void save()} title="⌘/Ctrl + Enter" className="max-desk:px-3">保存</Button>
          </div>
        </div>
      </div>
    </>
  );
}
