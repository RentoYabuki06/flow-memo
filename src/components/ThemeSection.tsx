"use client";
import { useEffect, useMemo, useState } from "react";
import { DEFAULT_MINUTE, disablePush, enablePush, loadMinute, pushSupport, saveMinute, sendTest } from "@/lib/push";
import { syncConfigured } from "@/lib/sync/supabase";
import { openQuestions, pickTheme, readAsked, type Asked } from "@/lib/dailyTheme";
import { tagHref } from "@/lib/route";
import { QUESTION_TAG } from "@/lib/tags";
import { useApp, useIndex, useLive, useToday } from "./context";
import { Section } from "./Settings";
import { Button, field, Link } from "./ui";

const toText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function PushControls() {
  const { repo, toast } = useApp();
  const { index } = useIndex();
  const endpoint = useLive((r) => r.getSetting("pushEndpoint", ""), "");
  const [minute, setMinute] = useState(DEFAULT_MINUTE);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    loadMinute().then((m) => on && setMinute(m), () => {});
    return () => void (on = false);
  }, [endpoint]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn());
    } catch {
      toast("設定できませんでした。通信状態を確かめて、もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  };
  const support = pushSupport();
  if (support !== "ok")
    return <p className="mt-3 text-xs text-sub">{support === "install" ? "iPhoneで通知を受け取るには、Safariの共有ボタンから「ホーム画面に追加」し、そのアイコンから開いてください。" : "このブラウザーは通知に対応していません。"}</p>;
  if (!endpoint)
    return (
      <Button kind="primary" className="mt-4" disabled={busy} onClick={() => void run(async () => ((await enablePush(repo, index.tz)) === "on" ? `毎日${toText(minute)}ごろに届きます` : "通知が許可されていません。端末の設定から、flow-memoの通知を許可してください。"))}>この端末で通知を受け取る</Button>
    );
  return (
    <div className="mt-4 flex flex-col gap-3">
      <label className="flex flex-wrap items-center justify-between gap-2">届く時刻（5分きざみ）
        <input type="time" step={300} value={toText(minute)} disabled={busy} className={`!w-40 ${field}`}
          onChange={(e) => {
            const [h, m] = e.target.value.split(":").map(Number);
            if (h === undefined || m === undefined || Number.isNaN(h + m)) return;
            const next = h * 60 + Math.floor(m / 5) * 5;
            const before = minute;
            setMinute(next);
            saveMinute(next, index.tz).catch(() => { setMinute(before); toast("時刻を保存できませんでした。"); });
          }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(async () => ((await sendTest()).sent ? "送りました。まもなく届きます" : "送れる端末がありませんでした。一度止めてから、もう一度受け取る設定にしてください。"))}>試しに送る</Button>
        <Button disabled={busy} onClick={() => void run(async () => { await disablePush(repo); return "この端末への通知を止めました"; })}>この端末では止める</Button>
      </div>
    </div>
  );
}

export function ThemeSection() {
  const { account, compose, composeTheme } = useApp();
  const { index, version } = useIndex();
  const today = useToday();
  const [asked, setAsked] = useState<Asked>({});
  useEffect(() => {
    let on = true;
    void readAsked().then((a) => on && setAsked(a));
    return () => void (on = false);
  }, [today]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => openQuestions(index), [index, version]);
  const theme = pickTheme(questions, asked);
  const waiting = questions.filter((q) => asked[q.id] === undefined).length;
  const write = () => {
    const memo = theme.id ? index.get(theme.id) : undefined;
    if (memo) compose(memo);
    else composeTheme(theme.text);
  };
  return (
    <Section title="毎日のテーマ">
      <p className="text-xs text-sub">今日のテーマ</p>
      <p className="mt-1 text-base">{theme.text}</p>
      <Button className="mt-3" onClick={write}>このテーマで書く</Button>
      <p className="mt-4 text-xs text-sub">考えたいことを思いついたら、メモに書いて入力欄の「？」を押し、保存してください。新しいものから1日に1つ届き、なくなると用意した100個から届きます。</p>
      <p><Link to={tagHref(QUESTION_TAG)} className="inline-flex min-h-11 items-center text-green-ink underline underline-offset-2">自分の考えたいこと（まだ届いていないもの {waiting}件）</Link></p>
      {syncConfigured && (account ? <PushControls /> : <p className="mt-3 text-xs text-sub">ログインすると、毎日決まった時刻に通知で受け取れます。</p>)}
    </Section>
  );
}
