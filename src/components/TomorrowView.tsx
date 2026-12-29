"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { chooseTheme, dayNumber, nextMorning, openQuestions, readChosen, readSchedule, type Chosen } from "@/lib/dailyTheme";
import { DEFAULT_MINUTE } from "@/lib/push";
import { emptyDraft, newId } from "@/lib/repo";
import { QUESTION_TAG } from "@/lib/tags";
import { useApp, useIndex, useLive } from "./context";
import { toText } from "./ThemeSection";
import { Button, field } from "./ui";

/** 夜の通知から開く。次の朝に考えることを、新しく書くか、残してある問いから選ぶ。 */
export function TomorrowView() {
  const { repo, toast } = useApp();
  const { index, version } = useIndex();
  const endpoint = useLive((r) => r.getSetting("pushEndpoint", ""), "");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Chosen>();
  const [morning, setMorning] = useState(DEFAULT_MINUTE);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    void Promise.all([readChosen(), readSchedule()]).then(([c, s]) => {
      if (!on) return;
      setChosen(c);
      if (s) setMorning(s.morning);
    });
    return () => void (on = false);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => openQuestions(index), [index, version]);
  const day = nextMorning(morning);
  const when = day === dayNumber() ? "今日の朝" : "明日の朝";
  const current = chosen?.day === day ? questions.find((q) => q.id === chosen.id) : undefined;

  const choose = async (id: string) => {
    const next = { id, day: nextMorning(morning) };
    await chooseTheme(next);
    setChosen(next);
    window.scrollTo({ top: 0 });
  };
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch {
      toast("保存できませんでした。もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    void run(async () => {
      const id = await repo.saveNew({ ...emptyDraft(), memoId: newId(), body: `${body} #${QUESTION_TAG}` });
      setText("");
      await choose(id);
    });
  };
  const others = questions.filter((q) => q.id !== current?.id);
  return (
    <>
      {current && (
        <section role="status" className="rounded-[10px] border border-green bg-card p-4 desk:p-5">
          <p className="text-xs text-sub">{when}のテーマ</p>
          <p className="mt-1 text-base [overflow-wrap:anywhere]">{current.text}</p>
          <p className="mt-2 text-xs text-sub">{endpoint ? `${toText(morning)}ごろに通知で届きます。` : "この端末では通知を受け取っていません。設定の「毎日のテーマ」から始められます。"}</p>
        </section>
      )}
      <form onSubmit={submit} className="rounded-[10px] border border-line bg-card p-4 desk:p-5">
        <label className="block text-sm font-semibold" htmlFor="tomorrow">{current ? "別のテーマに変える" : `${when}は、何をテーマに書きますか`}</label>
        <input id="tomorrow" value={text} onChange={(e) => setText(e.target.value)} placeholder="考えたいことを短く" autoComplete="off" enterKeyHint="done" maxLength={500} className={`mt-3 ${field}`} />
        <Button kind="primary" type="submit" className="mt-3" disabled={busy || !text.trim()}>これに決める</Button>
        {!current && <p className="mt-3 text-xs text-sub">決めなければ、残してある考えたいことか、用意した100個から届きます。</p>}
      </form>
      {others.length > 0 && (
        <section>
          <h2 className="px-1 py-2 text-sm font-semibold">残してある考えたいことから選ぶ</h2>
          <ul className="flex flex-col gap-2">
            {others.map((q) => (
              <li key={q.id} className="flex items-center gap-3 rounded-[10px] border border-line bg-card p-3 text-sm">
                <span className="line-clamp-3 min-w-0 flex-1 [overflow-wrap:anywhere]">{q.text}</span>
                <Button className="shrink-0" disabled={busy} aria-label={`「${q.text}」にする`} onClick={() => void run(() => choose(q.id))}>これにする</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
