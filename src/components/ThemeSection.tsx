"use client";
import { useEffect, useMemo, useState } from "react";
import { DEFAULT_MINUTE, DEFAULT_NIGHT, disablePush, enablePush, loadSchedule, pushSupport, saveSchedule, sendTest } from "@/lib/push";
import { syncConfigured } from "@/lib/sync/supabase";
import { openQuestions, pickTheme, readAsked, readChosen, type Asked, type Chosen, type Schedule } from "@/lib/dailyTheme";
import { tagHref } from "@/lib/route";
import { QUESTION_TAG } from "@/lib/tags";
import { useApp, useIndex, useLive, useToday } from "./context";
import { Section } from "./Settings";
import { Button, field, Link } from "./ui";

export const toText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function TimeField({ label, minute, disabled, onChange }: { label: string; minute: number; disabled: boolean; onChange: (m: number) => void }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2">{label}
      <input type="time" step={300} value={toText(minute)} disabled={disabled} className={`!w-40 ${field}`}
        onChange={(e) => {
          const [h, m] = e.target.value.split(":").map(Number);
          if (h !== undefined && m !== undefined && !Number.isNaN(h + m)) onChange(h * 60 + Math.floor(m / 5) * 5);
        }} />
    </label>
  );
}

function PushControls() {
  const { repo, toast } = useApp();
  const { index } = useIndex();
  const endpoint = useLive((r) => r.getSetting("pushEndpoint", ""), "");
  const [schedule, setSchedule] = useState<Schedule>({ morning: DEFAULT_MINUTE, night: DEFAULT_NIGHT, tz: index.tz });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    loadSchedule(index.tz).then((s) => {
      if (!on) return;
      setSchedule(s);
      setLoaded(true);
    }, () => {});
    return () => void (on = false);
  }, [endpoint, index]);
  const save = (patch: Partial<Schedule>) => {
    const before = schedule;
    const next = { ...before, ...patch, tz: index.tz };
    setSchedule(next);
    saveSchedule(next).catch(() => { setSchedule(before); toast("保存できませんでした。通信状態を確かめてください。"); });
  };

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
  const test = (kind: "morning" | "night") =>
    run(async () => ((await sendTest(kind)).sent ? "送りました。まもなく届きます" : "送れる端末がありませんでした。一度止めてから、もう一度受け取る設定にしてください。"));
  const support = pushSupport();
  if (support !== "ok")
    return <p className="mt-3 text-xs text-sub">{support === "install" ? "iPhoneで通知を受け取るには、Safariの共有ボタンから「ホーム画面に追加」し、そのアイコンから開いてください。" : "このブラウザーは通知に対応していません。"}</p>;
  if (!endpoint)
    return (
      <Button kind="primary" className="mt-4" disabled={busy} onClick={() => void run(async () => ((await enablePush(repo, index.tz)) === "on" ? `毎日${toText(schedule.morning)}ごろに届きます` : "通知が許可されていません。端末の設定から、flow-memoの通知を許可してください。"))}>この端末で通知を受け取る</Button>
    );
  return (
    <div className="mt-4 flex flex-col gap-3">
      <TimeField label="朝の通知（今日のテーマ）" minute={schedule.morning} disabled={busy || !loaded} onChange={(morning) => save({ morning })} />
      {schedule.night === null
        ? <Button className="self-start" disabled={busy || !loaded} onClick={() => save({ night: DEFAULT_NIGHT })}>夜にも「明日の朝のテーマ」を聞いてもらう</Button>
        : <>
            <TimeField label="夜の通知（明日の朝のテーマを決める）" minute={schedule.night} disabled={busy || !loaded} onChange={(night) => save({ night })} />
            <Button className="self-start" disabled={busy || !loaded} onClick={() => save({ night: null })}>夜の通知だけ止める</Button>
          </>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void test("morning")}>朝の通知を試す</Button>
        <Button disabled={busy} onClick={() => void test("night")}>夜の通知を試す</Button>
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
  const [chosen, setChosen] = useState<Chosen>();
  useEffect(() => {
    let on = true;
    void Promise.all([readAsked(), readChosen()]).then(([a, c]) => {
      if (!on) return;
      setAsked(a);
      setChosen(c);
    });
    return () => void (on = false);
  }, [today]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => openQuestions(index), [index, version]);
  const theme = pickTheme(questions, asked, chosen);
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
      <p className="mt-2"><Link to="tomorrow" className="inline-flex min-h-11 items-center text-green-ink underline underline-offset-2">明日の朝のテーマを決める</Link></p>
      <p className="mt-2 text-xs text-sub">考えたいことを思いついたら、メモに書いて入力欄の「？」を押し、保存してください。新しいものから1日に1つ届き、なくなると用意した100個から届きます。</p>
      <p><Link to={tagHref(QUESTION_TAG)} className="inline-flex min-h-11 items-center text-green-ink underline underline-offset-2">自分の考えたいこと（まだ届いていないもの {waiting}件）</Link></p>
      {syncConfigured && (account ? <PushControls /> : <p className="mt-3 text-xs text-sub">ログインすると、毎日決まった時刻に通知で受け取れます。</p>)}
    </Section>
  );
}
