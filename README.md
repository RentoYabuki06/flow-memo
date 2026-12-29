# flow-memo

日本語で書くための個人用メモアプリです。タイトルも分類も決めずに書きはじめられます。書いた量はヒートマップに積み重なり、過去の文章にあとから出会い直せます。

Mac とスマートフォンに入れて使える PWA で、オフラインでも動きます。

| Mac | スマートフォン |
|---|---|
| ![Macのホーム画面](docs/screens/mac-home.png) | ![スマートフォンのホーム画面](docs/screens/phone-home.png) |

ほかの画面は [docs/screens](docs/screens) にあります（写っているのは検証用のデータです）。

## 起動する（この端末のみ）

Node.js 20.9 以降が必要です。ログインや設定は要りません。

```bash
npm install
npm run build
npm start        # http://localhost:4321
```

メモは、開いたブラウザーの中（IndexedDB）に保存されます。

- **ほかの端末には同期されません。ブラウザーのデータを消去するとメモも消えます。** ときどき「設定 → バックアップ → 書き出す」でファイルに残してください。
- 保存先は URL ごとに分かれます。ポート番号を変えると、別の保存先になります。

開発中は `npm run dev` を使います。オフライン動作（Service Worker）は `npm run build` した版だけで有効です。

## 使い方

| したいこと | 操作 |
|---|---|
| 保存 | ⌘/Ctrl + Enter、または「保存」（Enter は改行） |
| 検索 | ⌘/Ctrl + K。空白で区切ると AND。「条件」で日付・タグ・画像を指定 |
| タグ | 本文に `#研究/ペプチド` のように書く。親タグで絞ると下の階層も出る |
| 引用 | 本文で `@` のあとに言葉を打って選ぶ。またはメモの「…」→「引用して書く」 |
| 問い | `#問い` を付けて残し、左の「問い」から「この問いで書く」 |
| 書式 | `**太字**`、`- 箇条書き`、`1. 番号付き`、`> 引用文` |

文字数は見た目の1文字単位で数えます。空白・改行・書式記号・タグ・引用元の文章は含みません（「朝に書く。 #習慣」は5文字）。

## Mac とスマートフォンを同期する

[Supabase](https://supabase.com/) のプロジェクトを1つ使います。

### 1. データベースを用意する

Supabase でプロジェクトを作り、マイグレーションを流します。

```bash
npx supabase login
npx supabase link --project-ref <プロジェクトのID>
npx supabase db push
```

CLI を使わない場合は、`supabase/migrations/` の SQL を管理画面の SQL Editor に貼り付けて実行しても同じです。画像用の非公開バケットもこの中で作られます。

### 2. ログインまわりを確かめる

管理画面の Authentication で次の2つを見ます。メールの文面は標準のままで動きます。

- **URL Configuration**: Site URL を、アプリを開く URL にします。手元で使うなら `http://localhost:4321`、公開したらその URL です。複数の URL で使うなら Redirect URLs にも加えます。
- **Sign In / Providers**: 自分の登録が済んだら「Allow new users to sign up」を切ります。ほかの人が登録できなくなります。

Supabase に付属のメール送信は、プロジェクトのチームメンバー宛てに1時間2通までです。自分の Supabase アカウントのアドレスで使うなら足ります。それ以外のアドレスを使うなら、[独自の SMTP](https://supabase.com/docs/guides/auth/auth-smtp) を設定してください。

ほかのアプリと同じプロジェクトに同居させると、利用者の一覧、ログインの設定、公開用のキーが共通になります。先に、もう一方のアプリの表が RLS で守られているかを確かめてください。

### 3. 接続先を書いてビルドする

```bash
cp .env.example .env.local   # URL と publishable キーを書く
npm run build
```

`NEXT_PUBLIC_` で始まる値はブラウザーに公開されます。**secret キーや service_role キーは書かないでください。** 値はビルド時に埋め込まれるため、変えたらビルドし直します。

### 4. ログインする

「設定 → 初めて使う」でメールアドレスとパスワードを登録し、届いた確認メールのリンクを開いてからログインします。2台目からはログインだけです。それまで端末だけに保存していたメモは自動では送らず、件数を見て「取り込む」を押したときだけアカウントに入ります。

### 同期のしくみ

- 書いたものは必ず先に端末へ保存し、同じトランザクションで「同期待ち」に入れます。
- 起動時、オンラインに戻ったとき、画面に戻ったとき、書いた直後に送受信します。画面を開いたままの端末には、ほかの端末の変更は自動では届きません。画面に戻るか「今すぐ同期」を押すと反映されます。
- 同じメモを2台で別々に編集したら、両方を残して画面に知らせます。
- 完全に削除したメモは、しばらく使っていなかった端末をつないでも戻りません。

## スマートフォンで使う

スマートフォンから開くには、`out/` を **HTTPS** で公開する必要があります（PWA とオフライン動作の条件です）。`out/` は静的ファイルだけなので、Cloudflare Pages、Netlify、Vercel などにそのまま置けます。

- 配信元のドメイン直下（`/`）に置いてください。サブフォルダーには対応していません。
- ホスティング側でビルドする場合は、ビルドコマンドを `npm run build`、公開フォルダーを `out` にし、環境変数も設定します。`next build` だけではオフライン動作と CSP が入りません。
- 接続先はrepoに入れず、ホスティング側の環境変数に置きます。Vercel では Settings → Environment Variables に `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` を登録します。未設定なら本番のビルドは失敗し、公開中の版はそのまま残ります。
- `sw.js` は長くキャッシュさせないでください（`Cache-Control: no-cache`）。

公開したら、iPhone は Safari の共有ボタンから「ホーム画面に追加」、Android は Chrome のメニューからインストールします。Mac は Safari の「ファイル → Dock に追加」、または Chrome のアドレスバーから入れられます。対応する端末では、アイコンの長押しから「書く」を直接開けます。

## 毎日のテーマの通知

毎日決まった時刻（初期値は 7:00）に、100個のテーマ集から1つを通知します。通知を開くと、テーマを添えた入力欄が開きます。「設定 → 毎日のテーマ → この端末で通知を受け取る」で始めます。ログインが必要で、iPhone ではホーム画面に追加したアプリの中でだけ使えます。

- テーマは `src/lib/themes.json` にあり、日付で決まります。一巡するまで同じものは出ません。
- サーバーから届くのは中身のない合図だけです。テーマは端末の中で選びます。
- 合図は、データベースの定期実行（5分ごと）が Edge Function `daily-theme` を呼んで送ります。署名用の鍵は最初に使ったときに自動で作られ、APIから見えないスキーマに保存されます。

用意するには、マイグレーションのあとに関数を置き、SQL Editor でその場所を登録します。

```bash
npx supabase functions deploy daily-theme
```

```sql
update flow_memo_private.push_config
set function_url = 'https://<プロジェクトのID>.supabase.co/functions/v1/daily-theme';
```

## バックアップと復元

- **書き出す**: 「設定 → バックアップ → 書き出す」。ZIP に、全データ（`backup.json`）、画像（`attachments/`）、月ごとに読める Markdown（`markdown/`）が入ります。書きかけの下書きは含みません。
- **復元する**: 「ファイルから復元」で ZIP を選ぶと、増える件数が先に表示されます。同じファイルを何度読み込んでもメモは重複しません。内容が違うメモは今の本文を変えず、バックアップ側を編集履歴に加えます。
- **印刷・PDF**: 「設定 → 印刷用の画面を開く」で月を選び、ブラウザーの印刷から PDF に保存します。

## 開発

```bash
npm run typecheck
npm run lint
npm test                 # 文字数・タグ・検索・統計などの単体テスト
npm run test:db          # 同期と権限。使い捨ての PostgreSQL に本番と同じマイグレーションを流す
npm run test:e2e         # ブラウザーでの通し確認
npm run seed -- 240      # テストデータ .tmp/seed.zip を作る（「ファイルから復元」で読み込む）
```

- `test:db` と `test:e2e` には Node.js 22.18 以降と PostgreSQL 15 以降の実行ファイルが必要です。見つからなければ `PG_BIN` で場所を指定します。
- ブラウザーは `npx playwright install chromium` で入ります。手元のものを使うなら `CHROMIUM_PATH` を指定します。
- Docker があれば、`npx supabase start` で本物の Supabase を手元に立てて試せます。

| 場所 | 役割 |
|---|---|
| `src/lib/text.ts` | 本文の解析。表示・文字数・タグ・検索がすべてここを通る |
| `src/lib/repo.ts` | 端末DBへの読み書き。本文と同期待ちを同時に記録する |
| `src/lib/store.ts` | 画面用の索引。件数や文字数を差分で更新する |
| `src/lib/sync/` | 送受信、3方向マージ、Supabase との接続 |
| `src/components/Editor.tsx` | 入力欄。下書き、日本語入力、画像 |
| `supabase/migrations/` | テーブル、行レベルセキュリティ、同期用の関数 |
| `supabase/functions/daily-theme/` | 毎日のテーマの合図を送る |
| `scripts/postbuild.mjs` | CSP とオフライン用ファイル一覧の埋め込み |
