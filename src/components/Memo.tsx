"use client";
import { memo as reactMemo, useMemo, useState, type ReactNode } from "react";
import { formatDateTime } from "@/lib/dates";
import { quoteFrom } from "@/lib/repo";
import { navigate, tagHref } from "@/lib/route";
import type { IndexedMemo } from "@/lib/store";
import { displayText, foldBody, highlightRanges, parseBody, type Inline } from "@/lib/text";
import type { MemoVersion } from "@/lib/types";
import { useApp, useImageUrl, useIndex, useLive, useSync } from "./context";
import { Editor, loadDraft, type LoadedDraft } from "./Editor";
import { Button, Confirm, Empty, Icon, Link, Menu, Modal, type MenuItem } from "./ui";

function Marked({ text, terms }: { text: string; terms: string[] }) {
  const ranges = highlightRanges(text, terms);
  if (!ranges.length) return text;
  const out: ReactNode[] = [];
  let pos = 0;
  for (const r of ranges) {
    out.push(text.slice(pos, r.start), <mark key={r.start}>{text.slice(r.start, r.end)}</mark>);
    pos = r.end;
  }
  return [...out, text.slice(pos)];
}

function Inlines({ nodes, terms, links }: { nodes: Inline[]; terms: string[]; links: boolean }) {
  return nodes.map((n, i) => {
    if (n.type === "bold") return <strong key={i}><Inlines nodes={n.children} terms={terms} links={links} /></strong>;
    const text = <Marked text={n.text} terms={terms} />;
    if (n.type === "tag") {
      const cls = "rounded bg-green-soft px-1 py-0.5 text-[0.9em] text-green-ink";
      return links ? <Link key={i} to={tagHref(n.path)} className={`${cls} hover:underline`}>{text}</Link> : <span key={i} className={cls}>{text}</span>;
    }
    if (n.type === "url") return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="text-green-ink underline underline-offset-2">{text}</a>;
    return <span key={i}>{text}</span>;
  });
}

/** 本文の描画。HTMLとしては一切解釈せず、解析結果から要素を組み立てる。 */
export function MemoBody({ body, terms = [], links = true }: { body: string; terms?: string[]; links?: boolean }) {
  const blocks = useMemo(() => parseBody(body), [body]);
  return (
    <div className="prose-ja">
      {blocks.map((b, i) => {
        const line = (l: Inline[], k: number) => <li key={k}><Inlines nodes={l} terms={terms} links={links} /></li>;
        if (b.type === "ul") return <ul key={i} className="list-disc pl-6">{b.items.map(line)}</ul>;
        if (b.type === "ol") return <ol key={i} start={b.start} className="list-decimal pl-7">{b.items.map(line)}</ol>;
        const lines = b.lines.map((l, k) => <span key={k}>{k > 0 && "\n"}<Inlines nodes={l} terms={terms} links={links} /></span>);
        return b.type === "quote" ? (
          <blockquote key={i} className="my-1 border-l-3 border-line pl-3 whitespace-pre-wrap text-sub">{lines}</blockquote>
        ) : (
          <p key={i} className="whitespace-pre-wrap">{lines}</p>
        );
      })}
    </div>
  );
}

export function Images({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!ids.length) return null;
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        {ids.map((id) => <Thumb key={id} id={id} onOpen={() => setOpen(id)} />)}
      </div>
      {open && <Lightbox id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Thumb({ id, onOpen }: { id: string; onOpen: () => void }) {
  const url = useImageUrl(id);
  if (!url) return <div className="flex size-28 items-center justify-center rounded-lg border border-line bg-hover p-2 text-center text-xs text-sub">画像はまだこの端末に届いていません</div>;
  return (
    <button type="button" aria-label="画像を拡大" onClick={onOpen} className="overflow-hidden rounded-lg border border-line print:border-none">
      <img src={url} alt="添付画像" loading="lazy" className="size-28 object-cover print:size-auto print:max-h-[90mm] print:max-w-full" />
    </button>
  );
}

function Lightbox({ id, onClose }: { id: string; onClose: () => void }) {
  const url = useImageUrl(id);
  return (
    <Modal title="画像" onClose={onClose} wide>
      {url && <a href={url} target="_blank" rel="noopener"><img src={url} alt="添付画像" className="mx-auto max-h-[70dvh] max-w-full" /></a>}
    </Modal>
  );
}

function QuoteBlocks({ memo }: { memo: IndexedMemo }) {
  const { index } = useApp().repo;
  return memo.quotes.map((q, i) => {
    const src = q.id ? index.get(q.id) : undefined;
    const gone = !q.id ? null : !src ? "引用元は削除されています" : src.trashedAt ? "引用元はゴミ箱にあります" : null;
    const text = <><span className="line-clamp-3 [overflow-wrap:anywhere]">{q.text}</span>{gone && <span className="text-xs">（{gone}）</span>}</>;
    const cls = "mb-2 block rounded-r-md border-l-3 border-line bg-bg px-3 py-2 text-sm leading-relaxed text-sub";
    return src && !src.trashedAt ? <Link key={i} to={`memo/${q.id}`} aria-label={`引用元を開く: ${q.text}`} className={`${cls} hover:border-green hover:text-ink`}>{text}</Link> : <div key={i} className={cls}>{text}</div>;
  });
}

const REASON: Record<MemoVersion["reason"], string> = { edit: "編集前", conflict: "別の変更と重なった版", restore: "復元前", backup: "バックアップの版" };

export function History({ memo, onClose }: { memo: IndexedMemo; onClose: () => void }) {
  const { repo, toast } = useApp();
  const list = useLive((r) => r.versions(memo.id), null as MemoVersion[] | null, memo.id);
  return (
    <Modal title="編集履歴" onClose={onClose} wide>
      {list && !list.length && <Empty>まだ編集していません。編集すると、前の版がここに残ります。</Empty>}
      <ol className="flex flex-col gap-3">
        {list?.map((v) => (
          <li key={v.id} className="rounded-lg border border-line p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs text-sub">
              <span>{formatDateTime(v.savedAt, repo.index.tz)}・{REASON[v.reason]}</span>
              <Button onClick={() => void repo.restoreVersion(v).then(() => { toast("この版に戻しました"); onClose(); }, () => toast("復元できませんでした"))}>この版に戻す</Button>
            </div>
            <MemoBody body={v.body} links={false} />
            <Images ids={v.attachmentIds} />
          </li>
        ))}
      </ol>
    </Modal>
  );
}

function SyncMark({ id }: { id: string }) {
  const { engine } = useApp();
  const { failed } = useSync();
  const pending = useLive((r) => (engine ? r.pendingMemoIds() : Promise.resolve(new Set<string>())), new Set<string>());
  if (failed.has(id)) return <span className="text-danger">同期エラー</span>;
  return pending.has(id) ? <span>同期待ち</span> : null;
}

const expanded = new Set<string>();

type CardProps = { memo: IndexedMemo; version: number; terms?: string[]; full?: boolean; footer?: ReactNode };

export const MemoCard = reactMemo(function MemoCard({ memo, terms = [], full = false, footer }: CardProps) {
  const { repo, compose, toast } = useApp();
  const [open, setOpen] = useState(() => expanded.has(memo.id));
  const [editing, setEditing] = useState<LoadedDraft | null>(null);
  const [history, setHistory] = useState(false);
  const folded = useMemo(() => (full ? null : foldBody(memo.body)), [full, memo.body]);
  const fail = () => toast("端末に保存できませんでした。もう一度お試しください。");

  if (editing)
    return <Editor initial={editing} onSaved={() => setEditing(null)} onCancel={() => setEditing(null)} startOpen={!window.matchMedia("(min-width: 56rem)").matches} />;

  const toggle = () => {
    if (open) expanded.delete(memo.id);
    else expanded.add(memo.id);
    setOpen(!open);
  };
  const trash = () =>
    repo.trash(memo.id).then(() => toast("ゴミ箱に移しました", { label: "元に戻す", run: () => void repo.restore(memo.id).catch(fail) }), fail);
  const copy = () =>
    navigator.clipboard.writeText(memo.body).then(() => toast("コピーしました"), () => toast("コピーできませんでした。本文を選択してコピーしてください。"));
  const items: MenuItem[] = [
    { label: "編集", run: () => void loadDraft(repo, `edit:${memo.id}`, memo).then(setEditing) },
    { label: "引用して書く", run: () => compose(memo) },
    { label: "コピー", run: () => void copy() },
    { label: memo.pinnedAt ? "ピン留めを外す" : "ピン留め", run: () => void repo.setPinned(memo.id, !memo.pinnedAt).catch(fail) },
    { label: "編集履歴", run: () => setHistory(true) },
    { label: "ゴミ箱に移す", danger: true, run: () => void trash() },
  ];
  if (!full) items.splice(2, 0, { label: "つながりを見る", run: () => navigate(`memo/${memo.id}`) });
  return (
    <article aria-label={quoteFrom(memo).text.slice(0, 40)} data-memo={memo.id} className="memo-card relative rounded-[10px] border border-line bg-card px-4 pt-1 pb-4 shadow-[0_1px_2px_rgb(0_0_0/0.03)] focus-within:[content-visibility:visible] has-[[role=menu]]:z-10 has-[[role=menu]]:[content-visibility:visible] desk:px-5">
      <header className="flex items-center gap-2 text-xs text-sub">
        <Link to={`memo/${memo.id}`} className="py-3 hover:text-ink hover:underline"><time dateTime={new Date(memo.createdAt).toISOString()}>{formatDateTime(memo.createdAt, repo.index.tz)}</time></Link>
        {memo.pinnedAt && <span className="flex items-center gap-0.5 text-green-ink"><Icon name="pin" size={14} />ピン留め</span>}
        <SyncMark id={memo.id} />
        <span className="-mr-2 ml-auto desk:-mr-3"><Menu label="メモの操作" items={items} /></span>
      </header>
      <QuoteBlocks memo={memo} />
      <MemoBody body={folded && !open ? folded : memo.body} terms={terms} />
      {folded && <button type="button" aria-expanded={open} onClick={toggle} className="-mb-2 min-h-11 text-sm text-green-ink hover:underline">{open ? "折りたたむ" : "続きを読む"}</button>}
      <Images ids={memo.attachmentIds} />
      {footer}
      {history && <History memo={memo} onClose={() => setHistory(false)} />}
    </article>
  );
});

/** ゴミ箱用のカード。 */
export function TrashCard({ memo }: { memo: IndexedMemo }) {
  const { repo, toast } = useApp();
  const [ask, setAsk] = useState(false);
  const fail = () => toast("端末に保存できませんでした。もう一度お試しください。");
  return (
    <article className="rounded-[10px] border border-line bg-card px-4 py-4 desk:px-5">
      <p className="mb-2 text-xs text-sub">{formatDateTime(memo.createdAt, repo.index.tz)} 作成</p>
      <MemoBody body={foldBody(memo.body) ?? memo.body} links={false} />
      <Images ids={memo.attachmentIds} />
      <div className="mt-3 flex gap-2">
        <Button onClick={() => void repo.restore(memo.id).then(() => toast("元の場所に戻しました"), fail)}>復元</Button>
        <Button kind="danger" onClick={() => setAsk(true)}>完全に削除</Button>
      </div>
      {ask && (
        <Confirm title="完全に削除しますか？" action="完全に削除" onClose={() => setAsk(false)} onConfirm={() => void repo.purge([memo.id]).then(() => toast("完全に削除しました"), fail)}>
          <p className="line-clamp-3 text-sub">{displayText(memo.body)}</p>
          <p className="mt-3">本文・画像・編集履歴を消します。元に戻せません。</p>
        </Confirm>
      )}
    </article>
  );
}

/** 日付の古い順に小さく並べる、参照用の一覧。 */
export function MemoLinks({ title, memos }: { title: string; memos: IndexedMemo[] }) {
  const { index } = useIndex();
  if (!memos.length) return null;
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-sub">{title}</h2>
      <ul className="flex flex-col gap-2">
        {memos.map((m) => (
          <li key={m.id}>
            <Link to={`memo/${m.id}`} className="block rounded-lg border border-line bg-card px-4 py-3 text-sm leading-relaxed hover:border-green">
              <span className="mb-0.5 block text-xs text-sub">{formatDateTime(m.createdAt, index.tz)}</span>
              <span className="line-clamp-3 [overflow-wrap:anywhere]">{quoteFrom(m).text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
