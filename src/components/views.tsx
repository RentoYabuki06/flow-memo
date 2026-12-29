"use client";
import { useEffect, useMemo, useState } from "react";
import { addMonths, dayKey, formatDateTime, formatDay, formatMonth, monthDays, weekday, WEEKDAYS } from "@/lib/dates";
import { findRelated } from "@/lib/related";
import { DEFAULT_REVIEW, pickReview, type ReviewConfig, type ReviewSet } from "@/lib/review";
import { dayHref, navigate } from "@/lib/route";
import { groupBy, heatLevel, manuscriptPages, streaks, summarize, type HeatMetric } from "@/lib/stats";
import type { IndexedMemo } from "@/lib/store";
import type { Conflict } from "@/lib/types";
import { useApp, useDesktop, useIndex, useLive, useToday } from "./context";
import { heatColor, Heatmap } from "./Heatmap";
import { Images, MemoBody, MemoCard, MemoLinks, TrashCard } from "./Memo";
import { Button, Confirm, Empty, field, Icon, IconButton, Link, Segmented } from "./ui";

const panel = "rounded-[10px] border border-line bg-card p-4 desk:p-5";

// ---- 1件のメモとつながり ----

export function MemoView({ id }: { id: string }) {
  const { index, version } = useIndex();
  const memo = index.get(id);
  const [related, setRelated] = useState<{ id: string; list: IndexedMemo[] }>({ id: "", list: [] });
  useEffect(() => {
    const m = index.get(id);
    if (!m || m.trashedAt) return;
    const stop = new AbortController();
    void findRelated(m, index.active(), 5, stop.signal).then((list) => !stop.signal.aborted && setRelated({ id, list }));
    return () => stop.abort();
  }, [id, index, version]);
  if (!memo) return <Empty>このメモは見つかりませんでした。削除されたか、まだこの端末に届いていません。</Empty>;
  if (memo.trashedAt) return <><Empty>このメモはゴミ箱にあります。</Empty><TrashCard memo={memo} /></>;
  const sources = memo.quotes.map((q) => index.get(q.id)).filter((m): m is IndexedMemo => !!m && !m.trashedAt);
  return (
    <>
      <MemoCard key={id} memo={memo} version={version} full />
      <MemoLinks title="引用元" memos={sources} />
      <MemoLinks title="このメモを引用したメモ" memos={index.citing(id)} />
      <MemoLinks title="関連メモ" memos={related.id === id ? related.list : []} />
    </>
  );
}

// ---- 今日の振り返り ----

const PERIODS: [number, string][] = [[0, "全期間"], [30, "直近30日"], [90, "直近90日"], [365, "直近1年"]];

export function ReviewView() {
  const { repo, compose } = useApp();
  const { index, version } = useIndex();
  const today = useToday();
  const stored = useLive((r) => r.getSetting<ReviewSet | null>("review", null), undefined as ReviewSet | null | undefined);
  const [open, setOpen] = useState(false);

  // 日付が変わったら、その日の組を作って覚える。同じ日のうちは組も位置も変えない
  useEffect(() => {
    if (stored === undefined || (stored?.day === today && stored.ids.length)) return;
    const config = stored?.config ?? DEFAULT_REVIEW;
    const ids = pickReview(index.active(), today, config);
    if (!ids.length && stored?.day === today) return;
    void repo.setSetting("review", { day: today, config, ids, at: 0 } satisfies ReviewSet);
  }, [stored, today, index, repo]);

  if (!stored || stored.day !== today) return null;
  const { config } = stored;
  const list = stored.ids.map((id) => index.get(id)).filter((m): m is IndexedMemo => !!m && !m.trashedAt);
  const at = Math.min(stored.at, Math.max(list.length - 1, 0));
  const memo = list[at];
  const go = (n: number) => void repo.setSetting("review", { ...stored, at: n });
  const change = (patch: Partial<ReviewConfig>) => {
    const next = { ...config, ...patch };
    void repo.setSetting("review", { day: today, config: next, ids: pickReview(index.active(), today, next), at: 0 } satisfies ReviewSet);
  };
  return (
    <>
      <div className="flex items-center justify-between gap-2 text-sm text-sub">
        <span>{formatDay(today)}{list.length > 0 && <span data-testid="review-position">・{at + 1} / {list.length}</span>}</span>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>対象を変える</Button>
      </div>
      {open && (
        <div className={`${panel} grid gap-3 desk:grid-cols-3`}>
          <label className="text-xs text-sub">タグ
            <select value={config.tag} onChange={(e) => change({ tag: e.target.value })} className={`mt-1 ${field}`}>
              <option value="">すべて</option>
              {config.tag && !index.tag(config.tag) && <option value={config.tag}>#{config.tag}</option>}
              {index.tags().map((t) => <option key={t.key} value={t.key}>#{t.path}</option>)}
            </select>
          </label>
          <label className="text-xs text-sub">期間
            <select value={config.days} onChange={(e) => change({ days: Number(e.target.value) })} className={`mt-1 ${field}`}>{PERIODS.map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select>
          </label>
          <label className="text-xs text-sub">件数
            <select value={config.size} onChange={(e) => change({ size: Number(e.target.value) })} className={`mt-1 ${field}`}>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}件まで</option>)}</select>
          </label>
        </div>
      )}
      {memo ? (
        <>
          <MemoCard key={memo.id} memo={memo} version={version} full />
          <div className="flex items-center justify-between gap-2">
            <Button disabled={at === 0} onClick={() => go(at - 1)}><Icon name="left" size={16} />前</Button>
            <Button onClick={() => compose(memo)}><Icon name="pen" size={16} />引用して書く</Button>
            <Button disabled={at >= list.length - 1} onClick={() => go(at + 1)}>次<Icon name="right" size={16} /></Button>
          </div>
        </>
      ) : (
        <Empty>{config.tag || config.days ? "この条件に合う、昨日以前のメモはありません。" : "読み返せるメモは、明日からここに届きます。"}</Empty>
      )}
    </>
  );
}

// ---- ランダムに読む ----

export function RandomView() {
  const { compose } = useApp();
  const { index, version } = useIndex();
  const pick = (not?: string) => {
    const all = index.active().filter((m) => m.id !== not);
    return all[Math.floor(Math.random() * all.length)]?.id ?? not ?? "";
  };
  const [id, setId] = useState(() => pick());
  const memo = index.get(id);
  if (!memo || memo.trashedAt) return index.active().length ? <div className="py-8 text-center"><Button onClick={() => setId(pick())}>別のメモを読む</Button></div> : <Empty>メモを書くと、ここで偶然に出会えます。</Empty>;
  return (
    <>
      <MemoCard key={id} memo={memo} version={version} full />
      <div className="flex justify-between gap-2">
        <Button onClick={() => compose(memo)}><Icon name="pen" size={16} />引用して書く</Button>
        <Button onClick={() => setId(pick(id))}><Icon name="shuffle" size={16} />別のメモ</Button>
      </div>
    </>
  );
}

// ---- 統計 ----

function Legend() {
  return <div className="flex items-center gap-1 text-xs text-sub">少{[0, 1, 2, 3, 4].map((l) => <span key={l} className="size-3 rounded-[3px]" style={{ background: heatColor(l) }} />)}多</div>;
}

function MonthCalendar({ metric }: { metric: HeatMetric }) {
  const { index } = useIndex();
  const today = useToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const days = monthDays(month);
  const sum = summarize(index.days, month);
  return (
    <div>
      <div className="flex items-center justify-between">
        <IconButton icon="left" label="前の月" onClick={() => setMonth(addMonths(month, -1))} />
        <span className="text-sm">{formatMonth(month)}<span className="ml-2 text-xs text-sub">{sum.count}件・{sum.chars.toLocaleString()}文字</span></span>
        <IconButton icon="right" label="次の月" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(addMonths(month, 1))} />
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((d) => <span key={d} className="text-xs text-sub">{d}</span>)}
        {days.map((day, i) => {
          const s = index.days.get(day);
          const l = heatLevel(s, metric);
          const style = i === 0 ? { gridColumnStart: weekday(day) + 1 } : undefined;
          const n = Number(day.slice(8));
          if (day > today) return <span key={day} style={style} className="flex h-11 items-center justify-center text-xs text-sub/60">{n}</span>;
          return (
            <Link key={day} to={dayHref(day)} aria-label={`${formatDay(day)} ${s ? `${s.count}件 ${s.chars}文字` : "記録なし"}`} style={{ ...style, background: heatColor(l) }}
              className={`flex h-11 items-center justify-center rounded-md text-xs ${l >= 3 ? "text-white dark:text-black" : ""} ${day === today ? "outline-2 outline-green-ink" : ""}`}>{n}</Link>
          );
        })}
      </div>
    </div>
  );
}

export function StatsView() {
  const { repo } = useApp();
  const { index, version } = useIndex();
  const today = useToday();
  const desktop = useDesktop();
  const metric = useLive((r) => r.getSetting<HeatMetric>("heatMetric", "count"), "count" as HeatMetric);
  const [span, setSpan] = useState<"year" | "month">(desktop ? "year" : "month");
  const [by, setBy] = useState<"month" | "year">("month");
  const { total, run, rows } = useMemo(
    () => ({ total: summarize(index.days), run: streaks(index.days.keys(), today), rows: groupBy(index.days, by === "month" ? 7 : 4) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, version, today, by],
  );
  const cells: [string, string, string][] = [
    ["メモ", total.count.toLocaleString(), "件"],
    ["文字", total.chars.toLocaleString(), "字"],
    ["執筆日数", total.days.toLocaleString(), "日"],
    ["現在の連続", run.current.toLocaleString(), "日"],
    ["最長の連続", run.longest.toLocaleString(), "日"],
    ["原稿用紙換算", manuscriptPages(total.chars), "枚"],
  ];
  return (
    <>
      <dl className={`${panel} grid grid-cols-3 gap-x-3 gap-y-4 desk:grid-cols-6`}>
        {cells.map(([label, n, unit]) => (
          <div key={label}><dt className="text-xs text-sub">{label}</dt><dd className="font-semibold [overflow-wrap:anywhere]" data-testid={`stat-${label}`}>{n}<span className="ml-0.5 text-xs font-normal text-sub">{unit}</span></dd></div>
        ))}
      </dl>
      <section className={panel}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Segmented label="表示する期間" value={span} options={[["month", "月"], ["year", "1年"]]} onChange={setSpan} />
          <Segmented label="色分けの基準" value={metric} options={[["count", "件数"], ["chars", "文字数"]]} onChange={(m) => void repo.setSetting("heatMetric", m)} />
        </div>
        {span === "month" ? <MonthCalendar metric={metric} /> : (
          <div className="overflow-x-auto p-0.5 [direction:rtl]"><div className="min-w-[42rem] [direction:ltr]"><Heatmap weeks={53} metric={metric} months /></div></div>
        )}
        <div className="mt-3 flex justify-end"><Legend /></div>
      </section>
      <section className={panel}>
        <Segmented label="集計の単位" value={by} options={[["month", "月別"], ["year", "年別"]]} onChange={setBy} />
        {rows.length ? (
          <table className="mt-3 w-full text-right text-sm">
            <thead><tr className="border-b border-line text-xs text-sub"><th scope="col" className="py-2 text-left font-normal">{by === "month" ? "月" : "年"}</th><th scope="col" className="font-normal">メモ</th><th scope="col" className="font-normal">文字</th><th scope="col" className="font-normal">日数</th><th scope="col" className="font-normal max-[359px]:hidden">原稿用紙</th></tr></thead>
            <tbody>
              {rows.map(([k, s]) => (
                <tr key={k} className="border-b border-line last:border-none"><th scope="row" className="py-2.5 text-left font-normal">{by === "month" ? formatMonth(k) : `${k}年`}</th><td>{s.count.toLocaleString()}</td><td>{s.chars.toLocaleString()}</td><td>{s.days}</td><td className="max-[359px]:hidden">{manuscriptPages(s.chars)}枚</td></tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>書いた日がここに積み重なります。</Empty>}
      </section>
      <p className="px-1 text-xs leading-relaxed text-sub">作成日で集計しています。空白・改行・書式記号・タグ・引用元の文章は文字数に含みません。</p>
    </>
  );
}

// ---- ゴミ箱 ----

export function TrashView() {
  const { repo, toast } = useApp();
  const { index } = useIndex();
  const [ask, setAsk] = useState(false);
  const list = index.trashed();
  if (!list.length) return <Empty>ゴミ箱は空です。</Empty>;
  return (
    <>
      <div className="flex items-center justify-between"><span className="text-sm text-sub">{list.length}件。自動では消えません。</span><Button kind="danger" onClick={() => setAsk(true)}>すべて完全に削除</Button></div>
      {list.slice(0, 200).map((m) => <TrashCard key={m.id} memo={m} />)}
      {ask && <Confirm title={`${list.length}件を完全に削除しますか？`} action="完全に削除" onClose={() => setAsk(false)} onConfirm={() => void repo.purge(list.map((m) => m.id)).then(() => toast("ゴミ箱を空にしました"), () => toast("削除できませんでした"))}><p>本文・画像・編集履歴を消します。元に戻せません。</p></Confirm>}
    </>
  );
}

// ---- 競合 ----

const CONFLICT_TEXT: Record<Conflict["kind"], string> = {
  content: "この端末と別の端末で、同じメモが別々に編集されました。今は別の端末の内容を表示しています。",
  trashed: "一方の端末でゴミ箱に移したメモが、もう一方で編集されていました。編集した内容を残したまま、ゴミ箱に入れています。",
  purged: "別の端末で完全に削除されたメモに、この端末で書き足していました。",
};

function ConflictCard({ c }: { c: Conflict }) {
  const { repo, toast } = useApp();
  const done = (keep: "local" | "remote" | "both", text: string) => void repo.resolveConflict(c, keep).then(() => toast(text), () => toast("保存できませんでした。もう一度お試しください。"));
  const drop = (text: string) => void repo.dismissConflict(c).then(() => toast(text));
  const side = (title: string, body: string, ids: string[]) => <div className="min-w-0 rounded-lg border border-line p-3"><h3 className="mb-2 text-xs text-sub">{title}</h3><MemoBody body={body} links={false} /><Images ids={ids} /></div>;
  return (
    <section className={panel}>
      <p className="mb-3 text-sm leading-relaxed">{CONFLICT_TEXT[c.kind]}</p>
      <div className={`grid gap-3 ${c.kind === "content" ? "desk:grid-cols-2" : ""}`}>
        {side(c.kind === "content" ? "この端末で書いた内容" : "残っている内容", c.kind === "trashed" ? (repo.index.get(c.memoId)?.body ?? c.local.body) : c.local.body, c.local.attachmentIds)}
        {c.kind === "content" && side("別の端末の内容", c.remote.body, c.remote.attachmentIds)}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {c.kind === "content" && <>
          <Button kind="primary" onClick={() => done("both", "両方をメモとして残しました")}>両方残す</Button>
          <Button onClick={() => done("local", "この端末の内容にしました。もう一方は編集履歴にあります")}>この端末の内容にする</Button>
          <Button onClick={() => drop("別の端末の内容にしました。この端末の内容は編集履歴にあります")}>別の端末の内容にする</Button>
        </>}
        {c.kind === "trashed" && <>
          <Button kind="primary" onClick={() => done("remote", "ゴミ箱から戻しました")}>ゴミ箱から戻す</Button>
          <Button onClick={() => drop("ゴミ箱に入れたままにしました")}>ゴミ箱に入れておく</Button>
        </>}
        {c.kind === "purged" && <>
          <Button kind="primary" onClick={() => done("both", "新しいメモとして残しました")}>新しいメモとして残す</Button>
          <Button kind="danger" onClick={() => drop("破棄しました")}>この内容も破棄する</Button>
        </>}
      </div>
    </section>
  );
}

export function ConflictsView() {
  const list = useLive((r) => r.conflicts(), null as Conflict[] | null);
  if (!list) return null;
  return list.length ? list.map((c) => <ConflictCard key={c.id} c={c} />) : <Empty>重なった変更はありません。</Empty>;
}

// ---- 印刷 ----

export function PrintView({ month }: { month: string }) {
  const { index } = useIndex();
  const valid = /^\d{4}-\d{2}$/.test(month);
  const memos = valid ? index.active().filter((m) => m.day.startsWith(month)).reverse() : [];
  return (
    <main className="mx-auto min-h-dvh max-w-2xl bg-card px-5 py-6 print:max-w-none print:p-0">
      <div className="no-print mb-8 flex flex-wrap items-center gap-2 border-b border-line pb-4">
        <Button onClick={() => navigate("settings")}>戻る</Button>
        <input type="month" aria-label="印刷する月" value={valid ? month : ""} onChange={(e) => e.target.value && navigate(`print/${e.target.value}`, true)} className={`!w-44 ${field}`} />
        <Button kind="primary" className="ml-auto" disabled={!memos.length} onClick={() => window.print()}>印刷・PDFに保存</Button>
      </div>
      {valid && <h1 className="mb-6 text-xl font-semibold">{formatMonth(month)}</h1>}
      {!memos.length && <Empty>この月の記録はありません。</Empty>}
      {memos.map((m, at) => {
        const day = m.day === memos[at - 1]?.day ? "" : m.day;
        return (
          <article key={m.id} className="print-memo mb-6">
            {day && <h2 className="print-day mt-8 mb-3 border-b border-line pb-1 font-semibold">{formatDay(day, false)}</h2>}
            <p className="print-day mb-1 text-xs text-sub">{formatDateTime(m.createdAt, index.tz).slice(11)}</p>
            {m.quotes.map((q, i) => <blockquote key={i} className="mb-2 border-l-3 border-line pl-3 text-sm text-sub">{q.text}</blockquote>)}
            <MemoBody body={m.body} links={false} />
            <Images ids={m.attachmentIds} />
          </article>
        );
      })}
    </main>
  );
}

export const currentMonth = (tz: string) => dayKey(Date.now(), tz).slice(0, 7);
