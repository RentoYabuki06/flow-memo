"use client";
import { useMemo, useState } from "react";
import { filterFromParams } from "@/lib/search";
import { QUESTION_TAG } from "@/lib/tags";
import { navigate, tagHref, useRoute } from "@/lib/route";
import type { HeatMetric } from "@/lib/stats";
import type { TagInfo } from "@/lib/store";
import { tagKey } from "@/lib/text";
import type { TagPin } from "@/lib/types";
import { useApp, useIndex, useLive, useSync } from "./context";
import { Heatmap } from "./Heatmap";
import { Icon, Link, type IconName } from "./ui";


function Item({ to, icon, label, count, active, onNavigate, onClick }: { to: string; icon: IconName; label: string; count?: number; active: boolean; onNavigate?: () => void; onClick?: () => void }) {
  return (
    <Link to={to} onNavigate={() => { onClick?.(); onNavigate?.(); }} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm desk:min-h-9 ${active ? "bg-green-soft font-medium text-green-ink" : "hover:bg-hover"}`}>
      <Icon name={icon} size={18} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && <span className="text-xs font-normal text-sub">{count.toLocaleString()}</span>}
    </Link>
  );
}

function TagTree({ tags, depth, prefix, active, onNavigate }: { tags: TagInfo[]; depth: number; prefix: string; active: string; onNavigate?: () => void }) {
  const here = tags.filter((t) => t.key.split("/").length === depth && (!prefix || t.key.startsWith(`${prefix}/`)));
  return <ul>{here.map((t) => <TagRow key={t.key} tag={t} tags={tags} depth={depth} active={active} onNavigate={onNavigate} />)}</ul>;
}

function TagRow({ tag, tags, depth, active, onNavigate }: { tag: TagInfo; tags: TagInfo[]; depth: number; active: string; onNavigate?: () => void }) {
  const [open, setOpen] = useState(active.startsWith(`${tag.key}/`));
  const kids = tags.some((t) => t.key.startsWith(`${tag.key}/`));
  const name = tag.path.split("/").pop();
  return (
    <li>
      <div className="flex items-center" style={{ paddingLeft: `${(depth - 1) * 0.875}rem` }}>
        {kids ? (
          <button type="button" aria-label={`${name}の下の階層を${open ? "閉じる" : "開く"}`} aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-11 w-8 shrink-0 items-center justify-center rounded text-sub hover:text-ink desk:h-8 desk:w-6">
            <Icon name={open ? "down" : "right"} size={14} />
          </button>
        ) : <span className="w-8 shrink-0 desk:w-6" />}
        <Link to={tagHref(tag.path)} onNavigate={onNavigate} aria-current={active === tag.key ? "page" : undefined} className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md pr-2.5 pl-1.5 text-sm desk:min-h-8 ${active === tag.key ? "bg-green-soft text-green-ink" : "hover:bg-hover"}`}>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <span className="text-xs text-sub">{tag.count.toLocaleString()}</span>
        </Link>
      </div>
      {open && kids && <TagTree tags={tags} depth={depth + 1} prefix={tag.key} active={active} onNavigate={onNavigate} />}
    </li>
  );
}

function SyncLine({ onNavigate }: { onNavigate?: () => void }) {
  const { account } = useApp();
  const { status } = useSync();
  const pending = useLive((r) => r.pendingCount(), 0);
  const text = !account ? "端末に保存済み"
    : status === "syncing" ? "同期中…"
    : status === "error" ? "同期エラー（端末には保存済み）"
    : status === "auth" ? "再ログインが必要（端末には保存済み）"
    : pending ? `同期待ち ${pending}件（端末には保存済み）`
    : status === "offline" ? "オフライン（端末に保存済み）"
    : "同期済み";
  return <Link to="settings" onNavigate={onNavigate} data-testid="sync-status" className={`flex min-h-11 items-center px-2.5 text-xs hover:underline desk:min-h-8 ${status === "error" || status === "auth" ? "text-danger" : "text-sub"}`}>{text}</Link>;
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { index, version } = useIndex();
  const route = useRoute();
  const metric = useLive((r) => r.getSetting<HeatMetric>("heatMetric", "count"), "count" as HeatMetric);
  const pins = useLive((r) => r.pinnedTags(), [] as TagPin[]);
  const tags = useMemo(() => index.tags(), [index, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = filterFromParams(route.params);
  const home = route.view === "";
  const activeTag = home && f.tags.length === 1 ? tagKey(f.tags[0]!) : "";
  const count = [...index.days.values()].reduce((n, d) => n + d.count, 0);
  const nav = { onNavigate };
  return (
    <div className="flex flex-col gap-5">
      <Link to="" onNavigate={onNavigate} className="px-2.5 text-sm font-semibold tracking-wide">flow-memo</Link>
      <Link to="stats" onNavigate={onNavigate} aria-label={`統計を開く。メモ${count}件、${index.chars}文字、執筆${index.days.size}日`} className="flex justify-between gap-2 px-2.5">
        {([["メモ", count], ["文字", index.chars], ["執筆日", index.days.size]] as const).map(([label, n]) => (
          <span key={label} className="min-w-0">
            <span className="block text-lg leading-tight font-semibold" data-testid={`total-${label}`}>{n.toLocaleString()}</span>
            <span className="text-xs text-sub">{label}</span>
          </span>
        ))}
      </Link>
      <div className="px-2.5" role="group" aria-label="直近12週の記録">
        <Heatmap weeks={12} metric={metric} selected={home && f.from && f.from === f.to ? f.from : undefined} onNavigate={onNavigate} />
      </div>
      <nav aria-label="メニュー">
        <Item to="" icon="notes" label="すべてのメモ" active={home && !route.hash} {...nav} />
        <Item to="review" icon="calendar" label="今日の振り返り" active={route.view === "review"} {...nav} />
        <Item to="random" icon="shuffle" label="ランダムに読む" active={route.view === "random"} {...nav} />
        <Item to={tagHref(QUESTION_TAG)} icon="question" label="問い" count={index.tag(QUESTION_TAG)?.count ?? 0} active={activeTag === QUESTION_TAG} {...nav} />
        <Item to="?untagged=1" icon="untagged" label="タグなし" count={index.untagged} active={home && f.untagged} {...nav} />
        <Item to="stats" icon="chart" label="統計" active={route.view === "stats"} {...nav} />
        <Item to="trash" icon="trash" label="ゴミ箱" active={route.view === "trash"} {...nav} />
        <Item to="settings" icon="gear" label="設定" active={route.view === "settings"} {...nav} />
      </nav>
      {pins.length > 0 && (
        <section>
          <h2 className="px-2.5 pb-1 text-xs text-sub">固定したタグ</h2>
          {pins.map((p) => <Item key={p.key} to={tagHref(p.path)} icon="tag" label={p.path} count={index.tag(p.key)?.count ?? 0} active={activeTag === p.key} {...nav} />)}
        </section>
      )}
      {tags.length > 0 && (
        <section>
          <h2 className="px-2.5 pb-1 text-xs text-sub">タグ</h2>
          <TagTree tags={tags} depth={1} prefix="" active={activeTag} onNavigate={onNavigate} />
        </section>
      )}
      <SyncLine onNavigate={onNavigate} />
    </div>
  );
}

export const openSearch = () => {
  if (window.location.hash.startsWith("#/?") || /^(#\/?)?$/.test(window.location.hash)) window.dispatchEvent(new Event("flow-memo:search"));
  else {
    navigate("");
    requestAnimationFrame(() => window.dispatchEvent(new Event("flow-memo:search")));
  }
};
