"use client";
import { useEffect, useState, type ReactNode } from "react";
import { createBackup, readBackup, type LoadedBackup } from "@/lib/backup";
import { clearAuthLink, takeAuthLink } from "@/lib/authLink";
import { dayKey, DEFAULT_TZ, formatDateTime, isValidTimeZone } from "@/lib/dates";
import { Repo, type ImportData, type ImportResult } from "@/lib/repo";
import { disablePush } from "@/lib/push";
import { navigate } from "@/lib/route";
import { getSupabase, syncConfigured } from "@/lib/sync/supabase";
import { useApp, useIndex, useLive, useSync } from "./context";
import { ThemeSection } from "./ThemeSection";
import { readTheme, setTheme, type Theme } from "./theme";
import { Button, field, Modal, Segmented } from "./ui";
import { currentMonth } from "./views";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="rounded-[10px] border border-line bg-card p-4 text-sm leading-relaxed desk:p-5"><h2 className="mb-3 font-semibold">{title}</h2>{children}</section>;
}

const MIN_PASSWORD = 8;

function authMessage(e: unknown): string {
  const { status, code } = e as { status?: number; code?: string };
  switch (code) {
    case "invalid_credentials": return "メールアドレスかパスワードが違います。";
    case "email_not_confirmed": return "メールアドレスの確認が済んでいません。届いたメールのリンクを開いてください。";
    case "weak_password": return "パスワードが短すぎるか、推測されやすいものです。別のものにしてください。";
    case "same_password": return "今と同じパスワードです。別のものにしてください。";
    case "signup_disabled": return "このアプリでは新しい登録を受け付けていません。";
    case "email_address_not_authorized": return "このアドレスには確認メールを送れません。Supabase に登録したアドレスを使ってください。";
  }
  if (status === 429) return "短い間に何度も試したため、一時的に止められています。時間をおいてお試しください。";
  if (!status || status >= 500) return "接続できませんでした。通信状態を確かめてください。";
  return "うまくいきませんでした。入力した内容を確かめてください。";
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

const here = () => `${window.location.origin}/`;

function SignIn({ email: known = "" }: { email?: string }) {
  const { switchAccount, account, engine, toast } = useApp();
  const [mode, setMode] = useState<"in" | "up" | "forgot">("in");
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState(() => {
    const link = takeAuthLink();
    return link?.kind === "confirmed" ? "メールアドレスを確認しました。ログインしてください。" : link?.kind === "expired" ? "リンクの期限が切れているか、すでに使われています。確認が済んでいれば、そのままログインできます。" : "";
  });
  const { busy, error, setError, run } = useSubmit();
  const go = (m: typeof mode) => { setMode(m); setError(""); setNotice(""); setPassword(""); };
  const submit = () => run(async () => {
    const { auth } = await getSupabase();
    const address = email.trim();
    if (mode === "forgot") {
      const { error } = await auth.resetPasswordForEmail(address, { redirectTo: here() });
      if (error) throw error;
      setNotice("登録済みのアドレスなら、再設定用のメールが届きます。このブラウザーでリンクを開いてください。");
      return;
    }
    if (mode === "up") {
      const { data, error } = await auth.signUp({ email: address, password, options: { emailRedirectTo: here() } });
      if (error) throw error;
      // すでに登録のあるアドレスでは、identities が空の利用者が返る
      if (data.user && !data.user.identities?.length) {
        go("in");
        setNotice("このアドレスは登録済みです。ログインしてください。");
        return;
      }
      if (!data.session) {
        go("in");
        setNotice("確認メールを送りました。リンクを開いて確認したら、ここでログインしてください。どの端末で開いてもかまいません。開いた先のページが表示されなくても、確認は済んでいます。");
        return;
      }
    }
    const { data, error } = await auth.signInWithPassword({ email: address, password });
    if (error) throw error;
    clearAuthLink();
    if (account?.uid === data.user.id) {
      toast("ログインしました");
      await engine?.sync();
    } else await switchAccount({ uid: data.user.id, email: data.user.email ?? address });
  });
  const link = "min-h-11 text-sm text-green-ink hover:underline";
  return (
    <form className="mt-3 flex max-w-sm flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {notice && <p role="status" className="rounded-lg bg-green-soft px-3 py-2">{notice}</p>}
      <label className="text-xs text-sub">メールアドレス<input type="email" name="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={`mt-1 ${field}`} /></label>
      {mode !== "forgot" && (
        <label className="text-xs text-sub">{mode === "up" ? `パスワード（${MIN_PASSWORD}文字以上）` : "パスワード"}
          <input key={mode} type="password" name="password" required minLength={mode === "up" ? MIN_PASSWORD : undefined} autoComplete={mode === "up" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} className={`mt-1 ${field}`} />
        </label>
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <Button type="submit" kind="primary" disabled={busy}>{{ in: "ログイン", up: "登録する", forgot: "再設定メールを送る" }[mode]}</Button>
      <div className="flex flex-wrap gap-x-5">
        {mode === "in" ? <>
          <button type="button" className={link} onClick={() => go("up")}>初めて使う</button>
          <button type="button" className={link} onClick={() => go("forgot")}>パスワードを忘れた</button>
        </> : <button type="button" className={link} onClick={() => go("in")}>ログインに戻る</button>}
      </div>
    </form>
  );
}

/** 再設定メールのリンクから開いたとき。新しいパスワードを決めるまでは、ログインした状態にしない。 */
function ResetPassword() {
  const { switchAccount, account, engine, toast } = useApp();
  const [link, setLink] = useState(takeAuthLink);
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();
  if (link?.kind !== "recovery") return null;
  const close = () => { clearAuthLink(); setLink(null); };
  const submit = () => run(async () => {
    const { auth } = await getSupabase();
    const session = await auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });
    if (session.error) throw session.error;
    const { data, error } = await auth.updateUser({ password });
    if (error) throw error;
    toast("パスワードを変えました");
    close();
    if (account?.uid === data.user.id) await engine?.sync();
    else await switchAccount({ uid: data.user.id, email: data.user.email ?? link.email });
  });
  return (
    <Section title="新しいパスワード">
      <p>{link.email} のパスワードを決めてください。</p>
      <form className="mt-3 flex max-w-sm flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <input type="email" name="email" autoComplete="username" value={link.email} readOnly hidden />
        <label className="text-xs text-sub">新しいパスワード（{MIN_PASSWORD}文字以上）<input type="password" name="new-password" required minLength={MIN_PASSWORD} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`mt-1 ${field}`} /></label>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex gap-2"><Button type="submit" kind="primary" disabled={busy}>変更してログイン</Button><Button disabled={busy} onClick={close}>やめる</Button></div>
      </form>
    </Section>
  );
}

/** 「この端末のみ」に残っているメモを、本人の操作でアカウントに取り込む。 */
function ImportLocal() {
  const { repo, account, toast } = useApp();
  const { version } = useIndex();
  const [found, setFound] = useState<{ data: ImportData; plan: ImportResult; draft: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    void (async () => {
      const local = new Repo(null);
      try {
        await local.open();
        const data = await local.exportData();
        const draft = await local.loadDraft("new");
        if (on) setFound({ data, plan: repo.planImport(data), draft: !!draft?.body && !repo.index.get(draft.memoId) });
      } finally {
        local.close();
      }
    })();
    return () => void (on = false);
  }, [repo, version]);
  if (!found || (!found.plan.added && !found.plan.different && !found.draft)) return null;
  const run = async () => {
    setBusy(true);
    const local = new Repo(null);
    try {
      await local.open();
      await repo.importData(found.data);
      const d = await local.loadDraft("new");
      if (d?.body && !(await repo.db.drafts.get(`kept:${d.memoId}`))) await repo.db.drafts.put({ ...d, key: `kept:${d.memoId}`, attachmentIds: [] });
      await repo.reload([]);
      toast(`${found.plan.added}件を取り込みました`);
    } catch {
      toast("取り込みが途中で止まりました。もう一度行っても重複しません。");
    } finally {
      local.close();
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 rounded-lg border border-line bg-bg p-3">
      <p>「この端末のみ」に保存したメモが{found.plan.added}件あります。取り込むと {account?.email} に保存され、同じアカウントのほかの端末にも届きます。</p>
      {found.plan.different > 0 && <p className="mt-1">内容が違う{found.plan.different}件は、今のメモを変えずに編集履歴へ加えます。</p>}
      {found.draft && <p className="mt-1">書きかけの文章もコピーします（画像を除く）。</p>}
      <p className="mt-1 text-xs text-sub">「この端末のみ」側のメモも残ります。</p>
      <Button kind="primary" className="mt-3" disabled={busy} onClick={() => void run()}>{busy ? "取り込み中…" : "取り込む"}</Button>
    </div>
  );
}

function SignOut() {
  const { repo, engine, switchAccount } = useApp();
  const [open, setOpen] = useState(false);
  const [wipe, setWipe] = useState(false);
  const pending = useLive((r) => r.pendingCount(), 0);
  const conflicts = useLive(async (r) => (await r.conflicts()).length + (await r.keptDrafts()).length, 0);
  const safe = !pending && !conflicts;
  const run = async () => {
    const drop = wipe && safe;
    // この端末に、前の利用者あての通知が届かないようにする
    await disablePush(repo).catch(() => {});
    await (await getSupabase()).auth.signOut({ scope: "local" });
    await switchAccount(null);
    if (drop) await new Repo(repo.uid).destroy();
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>ログアウト</Button>
      {open && (
        <Modal title="ログアウト" onClose={() => setOpen(false)}>
          <div className="text-sm leading-relaxed">
            {pending > 0 && <p className="mb-2">まだ同期していない変更が<strong>{pending}件</strong>あります。ログアウトしてもこの端末に残り、同じアカウントで再びログインすると同期されます。</p>}
            <p>ログアウトすると、このアカウントのメモは画面に出なくなります。</p>
            {safe ? (
              <label className="mt-3 flex min-h-11 items-center gap-2"><input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} className="size-5 accent-green" />この端末からもメモと下書きを消す</label>
            ) : <p className="mt-2 text-xs text-sub">同期や確認が済んでいない内容があるため、この端末のデータは消せません。</p>}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            {pending > 0 && <Button onClick={() => void engine?.sync()}>先に同期する</Button>}
            <Button kind="danger" onClick={() => void run()}>ログアウト</Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function SyncSection() {
  const { account, engine, repo } = useApp();
  const sync = useSync();
  const pending = useLive((r) => r.pendingCount(), 0);
  if (!syncConfigured)
    return <Section title="保存先"><p>この端末のブラウザーだけに保存しています。ほかの端末には同期されません。</p><p className="mt-2"><strong>ブラウザーのデータを消去すると、メモも失われます。</strong>下の「バックアップ」から、ときどきファイルに書き出してください。</p><p className="mt-2 text-xs text-sub">MacとスマートフォンのあいだでメモをそろえるにはSupabaseの設定が必要です。手順はREADMEにあります。</p></Section>;
  if (!account)
    return <Section title="保存先と同期"><p>今はこの端末のブラウザーだけに保存しています。<strong>ブラウザーのデータを消去すると、メモも失われます。</strong></p><p className="mt-2">ログインすると、同じアカウントのMacとスマートフォンでメモがそろいます。今あるメモを取り込むかどうかは、ログインのあとで選べます。</p><SignIn /></Section>;
  const text = { off: "", idle: "同期済み", syncing: "同期中…", offline: "オフラインです。つながると自動で同期します", error: sync.message, auth: sync.message }[sync.status];
  return (
    <Section title="保存先と同期">
      <p>{account.email}</p>
      <p className="mt-1 text-sub">この端末に保存し、同期先にも送っています。</p>
      <p role="status" className={`mt-2 ${sync.status === "error" ? "text-danger" : ""}`}>{pending && sync.status === "idle" ? "同期待ち" : text}{pending > 0 && `（未送信 ${pending}件）`}{sync.lastSyncedAt && <span className="ml-2 text-xs text-sub">最終同期 {formatDateTime(sync.lastSyncedAt, repo.index.tz)}</span>}</p>
      {sync.status === "auth" && <SignIn email={account.email} />}
      <ImportLocal />
      <div className="mt-4 flex gap-2"><Button disabled={sync.status === "syncing"} onClick={() => void engine?.sync()}>今すぐ同期</Button><SignOut /></div>
    </Section>
  );
}

function BackupSection() {
  const { repo, toast } = useApp();
  const { index } = useIndex();
  const [busy, setBusy] = useState("");
  const [loaded, setLoaded] = useState<LoadedBackup | null>(null);
  const plan = loaded && repo.planImport(loaded.data);
  const save = async () => {
    setBusy("書き出しています…");
    try {
      const { blob, missing } = await createBackup(await repo.exportData(), index.tz);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `flow-memo-${dayKey(Date.now(), index.tz)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      toast(missing ? `書き出しました。まだこの端末に届いていない画像${missing}枚は含まれていません。` : "バックアップを書き出しました");
      await repo.setSetting("lastBackupAt", Date.now());
    } catch {
      toast("バックアップを作れませんでした。空き容量を確かめてください。");
    } finally {
      setBusy("");
    }
  };
  const read = async (file: File) => {
    setBusy("読み込んでいます…");
    try {
      setLoaded(await readBackup(file));
    } catch (e) {
      toast(e instanceof Error ? e.message : "読み込めませんでした。");
    } finally {
      setBusy("");
    }
  };
  const restore = async () => {
    setBusy("復元しています…");
    try {
      const r = await repo.importData(loaded!.data);
      setLoaded(null);
      toast(`${r.added}件を復元しました`);
    } catch {
      toast("復元が途中で止まりました。もう一度行っても重複しません。");
    } finally {
      setBusy("");
    }
  };
  const last = useLive((r) => r.getSetting<number | null>("lastBackupAt", null), null as number | null);
  return (
    <Section title="バックアップ">
      <p>すべてのメモ・画像・編集履歴・引用のつながりを、1つのZIPファイルに保存します。そのまま読めるMarkdownも入ります。書きかけの下書きは含みません。</p>
      {last && <p className="mt-1 text-xs text-sub">前回の書き出し {formatDateTime(last, index.tz)}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button kind="primary" disabled={!!busy} onClick={() => void save()}>書き出す</Button>
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-green-ink hover:bg-hover">
          ファイルから復元
          <input type="file" accept=".zip,application/zip" className="sr-only" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
        </label>
        {busy && <span role="status" className="text-sub">{busy}</span>}
      </div>
      {loaded && plan && (
        <Modal title="バックアップの内容" onClose={() => setLoaded(null)}>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt>書き出した日時</dt><dd>{Number.isNaN(Date.parse(loaded.exportedAt)) ? "不明" : formatDateTime(Date.parse(loaded.exportedAt), index.tz)}</dd>
            <dt>メモ</dt><dd data-testid="backup-total">{loaded.data.memos.length}件</dd>
            <dt>画像</dt><dd>{loaded.data.attachments.length}枚</dd>
            <dt className="mt-2 font-medium">新しく加わるメモ</dt><dd className="mt-2 font-medium" data-testid="backup-added">{plan.added}件</dd>
            <dt>すでにあるメモ</dt><dd>{plan.same}件</dd>
            <dt>内容が違うメモ</dt><dd>{plan.different}件</dd>
          </dl>
          {plan.different > 0 && <p className="mt-3 text-sm">内容が違うメモは今のまま変えず、バックアップ側の本文を編集履歴に加えます。</p>}
          {loaded.missingFiles > 0 && <p className="mt-3 text-sm text-danger">読み込めない画像が{loaded.missingFiles}枚あります。</p>}
          <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setLoaded(null)}>やめる</Button><Button kind="primary" disabled={!!busy} onClick={() => void restore()}>復元する</Button></div>
        </Modal>
      )}
    </Section>
  );
}

function StorageState() {
  const [state, setState] = useState<boolean | null>(null);
  useEffect(() => void navigator.storage?.persisted?.().then(setState), []);
  if (state === null) return null;
  return <p className="mt-3 text-xs text-sub">{state ? "ブラウザーの保存領域は保護されています。" : "空き容量が減ると、ブラウザーが保存領域を消すことがあります。ホーム画面やDockに追加すると消えにくくなります。"}</p>;
}

export function SettingsView() {
  const { repo, toast } = useApp();
  const { index } = useIndex();
  const [theme, set] = useState<Theme>(readTheme);
  const [tz, setTz] = useState(index.tz);
  return (
    <>
      {syncConfigured && <ResetPassword />}
      <SyncSection />
      <ThemeSection />
      <BackupSection />
      <Section title="印刷・PDF">
        <p>ひと月分の文章を日付順にまとめます。ブラウザーの印刷画面からPDFに保存できます。</p>
        <Button className="mt-3" onClick={() => navigate(`print/${currentMonth(index.tz)}`)}>印刷用の画面を開く</Button>
      </Section>
      <Section title="表示">
        <div className="flex flex-wrap items-center justify-between gap-2"><span>明るさ</span><Segmented label="明るさ" value={theme} options={[["system", "端末に合わせる"], ["light", "ライト"], ["dark", "ダーク"]]} onChange={(t) => { setTheme(t); set(t); }} /></div>
        <label className="mt-4 flex flex-wrap items-center justify-between gap-2">日付の基準にする地域
          <input list="tz" value={tz} onChange={(e) => setTz(e.target.value)} onBlur={() => {
            if (tz === index.tz) return;
            if (isValidTimeZone(tz)) void repo.setSetting("timeZone", tz).then(() => toast("日付の基準を変えました"));
            else { setTz(index.tz); toast("その地域名は使えません"); }
          }} className={`!w-56 ${field}`} />
          <datalist id="tz">{[DEFAULT_TZ, "Asia/Seoul", "Asia/Shanghai", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "UTC"].map((z) => <option key={z} value={z} />)}</datalist>
        </label>
        <StorageState />
      </Section>
    </>
  );
}
