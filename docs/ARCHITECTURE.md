# RepoRadar アーキテクチャ

## コンセプト

- お気に入りGitHubリポジトリの新着リリース・スター推移・アクティビティを一覧
- AI（Gemini）が各リリースノートを日本語3行要約（不変コンテンツなのでTTL無しでキャッシュ）
- 1日1回の「デイリーダイジェスト」（共有要約を組み立てた朝刊。追加のAI呼び出しなし）

## 技術スタック

| 領域           | 選定                                           | 備考                               |
| -------------- | ---------------------------------------------- | ---------------------------------- |
| フレームワーク | Next.js (App Router)                           | Server Components中心              |
| 認証           | Auth.js (next-auth v5) + GitHub OAuth          | JWT戦略。GitHubログイン=題材と一致 |
| DB             | PostgreSQL (ローカル: Docker / 本番: Supabase) | Prisma + migrate運用               |
| 外部API        | GitHub REST API                                | サーバーPATで5,000req/h            |
| AI             | Gemini API                                     | キャッシュ経由のみ                 |
| 状態管理       | TanStack Query + Zustand                       | football-trackerと同構成           |
| テスト（単体） | Vitest + Testing Library                       | passWithNoTests: false             |
| テスト（E2E）  | Playwright (Chromium)                          | 375px / desktop の2プロファイル    |

## ディレクトリ構成（計画）

```
src/
├── app/
│   ├── (main)/              # 認証必須（layoutはauth()ガードのみ。DOMを足さない）
│   │   ├── page.tsx         # 一面 = 紙面「日刊 RepoRadar」（Issue #31。ラテ欄は#41）
│   │   ├── radio/           # 深夜放送 JORR（Issue #32。木目意匠＝紙面統一の意図的例外）
│   │   ├── favorites/       # 購読面 = 台帳・銘柄検索・星取帳（Issue #42）
│   │   ├── trending/        # トレンド面 = 相場の全表（相場欄の続き面。Issue #41）
│   │   ├── repos/[owner]/[name]/  # 銘柄面 = 観測値+リリース履歴の連載+AI要約（Issue #41）
│   │   └── digest/          # 縮刷版 = 過去号のアーカイブ（Issue #41）
│   ├── (auth)/login/        # ログイン面 = 題字と一枚の白紙面（Issue #41）
│   ├── actions/             # Server Actions（全て認証必須）
│   │   ├── auth.ts          # signOutAction（紙面奥付の「退勤」）
│   │   ├── favorites.ts
│   │   └── summaries.ts     # AI要約の取得/生成トリガー
│   └── api/
│       ├── auth/[...nextauth]/
│       └── cron/digest/     # Vercel Cron専用（CRON_SECRETで保護）
├── components/
│   ├── features/            # paper（紙面） / radio（受信機） / releases / digest / favorites / trending
│   └── ui/                  # error-state（紙面調のエラー境界UI）のみ。#41でグローバルヘッダー
│                            # （layout/）と旧UI部品（empty-state / notice）を廃止
├── lib/
│   ├── env.ts               # 環境変数の唯一の入口（Zod検証）
│   ├── prisma.ts
│   ├── digest.ts            # 朝刊の組み立て（cron本体・entriesスキーマ）
│   ├── digest-window.ts     # 収集窓の純関数（prisma/env非依存。E2Eからも直接import）
│   ├── star-snapshot.ts     # 星数の日次スナップショット（cron相乗りの採取と相場欄向けの読み出し。RepoStarSnapshotの唯一の口）
│   ├── repo-key.ts          # owner/repo の同一性キー（純関数。保存側と表示側で共有）
│   ├── paper.ts             # 紙面の編集ロジック（純関数のみ）
│   ├── radio.ts             # 放送原稿の編集ロジック（純関数のみ。受信機UIからもimportする）
│   ├── latest-signals.ts    # お気に入りの最新リリース取得（紙面と深夜放送の共通の取得口）
│   ├── starred.ts           # GitHubスター一覧の取得口（購読面の表示と取り込みactionで共有）
│   ├── format.ts            # 表示フォーマッタ（漢数字・和文日付を含む）
│   ├── github/              # GitHub APIクライアント層
│   │   ├── client.ts        # fetch + rate-limitヘッダ処理 + /rate_limit観測
│   │   ├── schemas.ts       # レスポンスのZodスキーマ
│   │   └── cache-key.ts     # cacheKey生成
│   └── gemini/
│       ├── client.ts
│       └── prompts.ts       # リリース要約のプロンプト
├── hooks/
└── types/

tests/                       # Vitest（純粋関数・Server Action・コンポーネント）
e2e/                         # Playwright（下記「E2Eの方針」参照）
├── constants.ts             # ポート・E2E用シークレット・シードデータの唯一の出所
├── fixtures.ts              # 認証済みテスト拡張 / 外部通信ガード / 共通アサーション
├── global-setup.ts          # E2E専用DBの migrate deploy とシード
└── mock-github/             # GitHub REST APIのモックサーバーと応答データ
```

## データフロー

```
ブラウザ
  │  (Server Components / Server Actions)
  ▼
Next.js サーバー
  ├─→ GitHub API  … 公開データ取得。Next fetchキャッシュ + ETagで節約
  ├─→ PostgreSQL  … お気に入り / AI要約キャッシュ / ダイジェスト
  └─→ Gemini API  … キャッシュミス時のみ。結果は必ずDBへ保存
```

## AIコスト設計（最重要）

| コンテンツ           | cacheKey                   | TTL                    | 出力                                                  | 生成トリガー                                             |
| -------------------- | -------------------------- | ---------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| リリース要約         | `owner/repo@tagName`       | なし（リリースは不変） | 構造化JSON（見出し・前文・要点3行・破壊的変更・分野） | 詳細画面の初回表示時、または日次cronの事前生成（朝刊用） |
| デイリーダイジェスト | `digest:YYYY-MM-DD:userId` | なし                   | `entries` Json（共有要約の組み立て。LLM未使用）       | Vercel Cron（21:00 UTC）                                 |
| 観測手記（コラム）   | `column:YYYY-MM-DD`        | なし                   | 構造化JSON（2段落・約400字の常体随筆）                | digest cronの相乗り（要約生成の後・朝刊書き込みの後）    |

原則: **AI呼び出し回数 = 新規コンテンツ数**。同じリリースを何人が見ても生成は1回。
再生成が必要な場合（プロンプト改善時など）は管理者操作としてのみ実装し、クライアントに再生成フラグを渡さない。
promptVersion 4（#58）で入力に同一リポジトリの近号見出し（最大3件）が加わったが、これはキャッシュ済み行の
読み取りのみで**呼び出し回数は不変**（入力トークンが1件あたり百数十トークン増えるだけ）。
過去リリースは不変なので、文脈を足しても cacheKey の正当性は保たれる（生成は初回で凍結）。

デイリーダイジェストの朝刊化（Issue #30 / #36、`src/lib/digest.ts`）:

- 収集窓は「前日21:00 UTC〜当日21:00 UTC」の半開区間 (start, end]。cron（`vercel.json` の `0 21 * * *`）の
  実行時刻から「now以前の直近21:00 UTC」を終端として丸めるため、発火が数分遅れても窓はずれない
- cronはまず全ユーザー横断で窓内リリースを重複排除し、未生成のものだけ共有要約（`ReleaseSummary`）を
  `src/lib/release-summary.ts` の `ensureReleaseSummary`（詳細画面のServer Actionと同じ書き込み口）で生成する。
  ユーザーごとのダイジェストは要約の組み立てのみでLLMを呼ばない（= AI呼び出しは新規リリース数にのみ比例。
  冒頭の総括はルールベース生成）。副産物として詳細画面の「AI要約を表示」は翌朝には必ずキャッシュヒットする
- 本文が空のリリースと要約生成に失敗したリリースは summary=null のエントリとして載せ、リンクのみで報じる。
  両者は `noteless` フラグで区別する（true = 本文なし / false = 生成失敗。表示ラベルも分かれる）
- **組み立ては冪等**（Issue #36）: 毎回のcronは当日窓に加えて**前日窓もバックフィル**し、窓ごとに再組み立て結果を
  既存行と比較して改善するときだけ上書きする（`compareDigestEntries` = equal / improved / regressed）。
  これにより cron自体の失敗・タイムアウト・要約の一時障害は翌日の実行で自動回復し、
  取得失敗でリリースが欠けた再実行が配達済みの朝刊を削ることもない（regressed は旧を保持）。
  #30以前の旧形式行（`content` のみ）は決して上書きしない
- cronのリリース取得は `fetchReleases` の `fresh` オプションで **Data Cacheをバイパス**する（`no-store`）。
  詳細画面と取得URLを共有するため、直前に温まったキャッシュ（最大300秒前のスナップショット）が
  窓終端のリリースを恒久的に取りこぼすのを防ぐ
- cronの `maxDuration` は300秒（Fluid compute前提）。タイムアウトしても生成済み要約はプールに残り、
  翌日のバックフィルがダイジェストを埋め直す

観測手記（Issue #59、`src/lib/daily-column.ts`）:

- **cacheKey はグローバル**（`column:YYYY-MM-DD`）。userId を含まない唯一のAIコンテンツで、
  素材は全ユーザー横断でユニーク化した窓内リリースの**キャッシュ済み共有要約のみ**
  （見出し＋要点。`headline` が null の旧世代・縮退行は素材から外す）。リリースノート原文は
  決してプロンプトへ入れない。`composeColumnMaterial` に `userId` が届かないことが
  グローバルキーの正当性をコードの形で担保している
- **AI呼び出しは「まだ手記の無い日」1日につき1回**。1回のcron実行あたり**上限2回**
  （当日窓＋前日窓のバックフィル）で、定常状態は1日1回。ユーザー数にも銘柄数にも比例しない。
  プロンプト入力は件数（12件）と総字数（6,000字）の二重の帯で有界にし、落とした分は
  「ほかN件は省略」と本文に報せる（黙って切らない）
- **相乗りは朝刊の書き込みが全部終わってから**。手記1本の最悪値は2モデル×2試行×30秒 = 120秒、
  2窓で240秒あり、`maxDuration` 300秒の大半を食いうる。先に置くと病的な1回が全ユーザーの
  朝刊を巻き添えにするため、**本体を先に確定させる**（星数採取が「回復不能を先に」なのと
  同じ思想の裏返し。手記は翌日バックフィルできる）。窓は古い順に回すので、この実行で埋めた
  前日窓の書き出しが当日窓の反復回避の文脈になる
- **既存行は決して再生成しない**（`upsert` の `update` は空）。#36 の朝刊バックフィルと違い
  「改善による上書き」は無く、**欠けた日を埋めるだけ**。部分的な素材で書かれた手記は直らないが、
  これは原則9「過去は書き換えず、育ちは片方向」に従った意図的な非対称
- **縮退テキストは保存しない**（リリース要約と逆の判断）。`parseStructuredDailyColumn` は
  全ての失敗分岐で `fallbackText: null` を返すため、全滅時は例外になり行が作られない。
  手記には「救える断片」に当たるものが無く、形の崩れた散文をTTL無しのキャッシュへ焼き付けると
  修復経路の無いまま一面に載り続ける。書かずに休載へ倒し翌日へ回すほうが原則3に沿う
- cronの戻り値は窓ごとに `cached / generated / holiday / degraded / failed` を返す。
  **「書くことが無かった日（holiday）」と「書けなかった日（failed）」を必ず区別する**
- `promptVersion` はリリース要約とは**独立の世代**（`DAILY_COLUMN_PROMPT_VERSION`）
- 素材の並びは `hasBreaking` → 新しい順 → fullName で、`pickFrontPage` の「最大」と揃える
  （手記の書き出しと一面トップの主題が食い違わないようにするため）

星数の日次スナップショット（Issue #39、`src/lib/star-snapshot.ts`）:

- cronの役割は「朝刊の組み立て」と「星数の採取」の2つ。**新規cronは立てない**（Vercel Hobbyの本数制限、
  21:00 UTC = 窓終端 = 発行時刻なので観測時刻として意味が揃う、トレンド取得を同一実行で賄える）
- **採取フェーズは要約生成より前**（実際はリリース取得よりも前）に置く。スナップショットは時点データで
  **バックフィル不能**であり、#36 の自己修復枠組みが効かない初のデータのため、タイムアウト時には
  回復不能な採取を先に済ませ、回復可能な朝刊生成を後に回す。
  「依存関係の無い取得は直列にawaitしない」原則に対する意図的な例外
- 採取対象は**当日窓のみ**（前日窓はバックフィルしない）。トレンド上位30件（相場欄の表示は6行だが、
  順位の入れ替わりで翌日の前日比が欠けないための緩衝）と、全ユーザー横断でユニーク化したお気に入り全件。
  トレンドは検索1リクエストの `stargazers_count` を再利用し、お気に入りは1リポジトリ1リクエスト。
  両方に出た銘柄は**お気に入り側（`/repos` の直接読み）を採る**: `/search` の星数は非同期に更新される
  二次インデックス越しの値で、`fresh` はNextのData Cacheにしか効かないため
  - 観測窓の長さは `src/lib/paper.ts` の `MARKET_WINDOW_DAYS` を唯一の出所とし、採取・相場欄・
    トレンド面で共有する（ずれると採取側の母集団が表示銘柄を包含せず、前日比が静かに欠ける）。
    `/trending` は #39時点では独立窓だったが、#41 で「相場の全表（相場欄の続き面）」に再定義し統一した
  - ただし `createdAfter` の起点は相場欄がレンダー時刻・採取が窓終端なので、両者の窓は日中1日ずれる。
    採取側が常に等しいか広くなる向きなので表示銘柄は含まれるが、「同一の集合」ではない
    （順位の入れ替わりは上位30件の緩衝が吸収する）
- `fullName` は小文字に正規化して保存する（ケース違いのお気に入りが別行にならない）。
  同日の再実行は `@@unique([fullName, date])` + `skipDuplicates` で冪等かつ**先勝ち**。
  窓は `[D 21:00, D+1 21:00)` の24時間あるため、上書きを許すと日中の手動実行が
  「Dの21:00の観測」として何時間も後の星数を焼き付けてしまう（訂正不能・`createdAt` にも痕跡が残らない）
  - 改名リポジトリは404にならない（GitHubは301を返し `fetch` が追従する）ため、改名日を境に
    履歴が旧名・新名の2キーへ割れる。バックフィル不能なので表示側が欠測として扱う
- 採取の失敗は朝刊生成を止めない。トレンド検索（searchプール）とお気に入り（coreプール）は
  互いに巻き込まず、銘柄単位でも隔離する。フェーズごと失敗した場合はcronのレスポンスの `stars` が null になる。
  恒久欠測になる条件（トレンド失敗・取得404・書き込み失敗・観測ゼロ）は `console.error` に出す

リリース要約の構造化（`src/lib/gemini/structured.ts`）:

- 見出し（`headline`）・前文（`lede`）・破壊的変更フラグ（`hasBreaking`）・分野（`section`）は要約と**同一の1回の呼び出し**で得る
  （`generateStructured` ＝ `responseMimeType: application/json` + `responseSchema`）。項目が増えても呼び出し回数は増えない
- 出力の検証に失敗した場合は**既存のリトライ枠（2モデル × 各2試行）の内側**で作り直す。
  枠を使い切ったら要点テキストのみで縮退保存する（`headline` が null の行 ＝ 表示側は従来のテキスト表示にフォールバック）
- `promptVersion` はプロンプト世代（1 = 構造化以前 / 2 = 構造化JSON / 3 = 新聞常体・読点区切りの見出し・最終行は解釈 /
  4 = 前文の書き起こし規則・近号文脈・分野看板・平明化。#58）。
  TTL無しのキャッシュのままプロンプトを進化させるための世代管理で、既存行の再生成は管理者操作としてのみ行う
  （旧世代の行が縮刷版に残るのは新聞のアーカイブとして正しい。**既存行の `section` は null のまま** ＝ 看板なし表示）
- **文体契約（promptVersion 3以降）: `lines` は常体（だ・である）の完全文（句点終わり）・最終行は事実でなく解釈**。
  マークダウン記法は使わない（紙面はマークダウンを解釈せずそのまま印字する）。
  以後の消費箇所はこれを前提にする（短信 `composeBriefs` は末尾句点を落として採字、読み下し `toSpokenSummary` と
  lead-article の句点補完はどちらも冪等で、旧世代の句点なし行と混在しても壊れない）
- **第4版の追加契約（#58）**: 前文は和字（漢字・かな）で書き起こす（先頭1文字が一面のドロップキャップになる）・
  定型書き出しと注釈語の禁止・技術用語の直訳造語の禁止。`section` は `RELEASE_SECTIONS`（7分野）+「その他」の
  enum を responseSchema でモデル側にも強制し、Zod 側は**許可リスト外を検証失敗にせず null へ縮退**させる
  （リトライ枠を消費しない。「その他」も null ＝ 看板を捏造しない）。表示は二番手記事の欄名看板のみ
- 主モデルは `gemini-3.6-flash`・フォールバックは `gemini-2.5-flash`（#58 のA/B裁定。機械チェック全OKは
  3.6-flash のみ。flash-lite は文体契約をほぼ守れないためフォールバックからも外した）。
  3系は `thinkingBudget` が使えず `thinkingLevel` で思考を最小化する（`perModelGenerationConfig`）
- プロンプト調整時の標準検証は `scripts/sample-release-summary.mts`（実装と同一経路で実リリースを
  生成し文体契約を機械チェック。**DBには書かない**ためキャッシュを汚さず、同一リリースで
  文面を変えて比較する反復ができる——画面からの生成はキャッシュファースト＋再生成フラグ禁止
  （不変条件2）のため、この反復には構造的に使えない）。#58 からリポジトリごとに直近3リリースを
  古い順に連鎖生成し、先行生成の見出しを近号文脈として渡す＝実経路の `recentHeadlines` を再現する。
  `--model=` でモデル上書き（`claude:` 接頭辞はベンチ専用アダプタ。本番経路はGeminiのみ）
- 観測手記のサンプラは `scripts/sample-daily-column.mts`（#59）。同じ4銘柄の最新リリースを
  実経路で要約してから、その要約だけを素材に手記を生成する（1巡 = AI 5回・**DB非書込**）。
  機械チェックには紙面系の制約に加えて**捏造ガード**（手記に現れる数字・英字トークンが
  すべて素材に現れるか。大文字小文字は無視）と**複写ガード**（素材の見出しの丸写し）を入れてある——
  カタカナ音写は英字トークンを残さないまま捏造ガードをすり抜けるため、
  「素材の綴りを欧文のまま引いているか」も併せて見る
- **検証法の役割分担**（プロンプトに触るPRは両方を通す）:

  | 場面                 | 手段                                | 見えるもの / 見えないもの                                                 |
  | -------------------- | ----------------------------------- | ------------------------------------------------------------------------- |
  | プロンプトの反復開発 | サンプラ（上記）                    | 文面と文体契約が見える。**紙面での見え方は見えない**                      |
  | マージ前の最終目視   | プレビューデプロイ（→「デプロイ」） | 実UI・組版・375px・ストリーミングが見える。preview DBに書くので本番は無傷 |

紙面「日刊 RepoRadar」（Issue #31、`/` = `src/app/(main)/page.tsx`）:

- **AI呼び出しはゼロ**。一面・二番手は当日 `DailyDigest.entries`、短信の1行目は
  `ReleaseSummary` キャッシュの**読み取りのみ**。紙面表示からAI生成は絶対に発火させない
- 日付規則は「**常に今日の号**」: 紙面日付 = 窓終端（21:00 UTC = 朝6:00 JST）のJST日付。
  朝6時に翌号へ切り替わり、号数（創刊日 `FOUNDING_DATE_JST` からの経過日数+1）は毎日進む。
  当日の朝刊が無い日は一面のみ休載表示（他欄は生きたまま）
- 縮刷版（/digest）は**合本**（#67で全号を一形式に統一）: **当日号は綴じない**（一面が丸ごと
  報じているため。帰属日 < 当日帰属日の号だけを刷る。境界は同じ窓規則）。全号を合本行
  「日付　曜日　第N号　総括」（details）で綴じ、開くと目次（headline→銘柄面リンク + 破札。
  要約全文・エントリ日付・releaseName は刷らない＝全文は銘柄面のAI要約が持つ）。直近1号のみ
  初期展開。過去号は**発行朝**の日付で刷る（`paperDateForDigestDay` で帰属日から逆引き。
  帰属日の直刷りは一面と1日ずれて見える。#41で修正）。**創刊前の帰属日は号数を持たない**
  （`issueNumber: null` = 「創刊前の保存記録」の区分見出しの下に日付のみで綴じる。
  原則2「捏造しない」）。縮刷版の朱は合本行の▶と目次の破札のみ（三色原則）。
  各号には当日の**観測手記を目次の後に綴じる**が、**朱の縦帯は畳んで看板（`.kanban`）と本文だけ**に
  する（縮刷は意匠を畳むのが新聞の作法で、三色原則とも一致する。#59）。
  手記の引き当ては**この読者の号のcacheKey**で引く（「グローバルな手記の直近30本」だと、
  手記は全ユーザーの活動日に立つぶん自分の30号より短い期間しか覆えず、古い号の手記が
  静かに欠ける）。購読数のcountとは並列のまま、手記のクエリだけを号の取得に連鎖させる
- 観測手記（#59）: 下段を02モックの組みへ戻し、**左＝観測手記（縦書きの朱帯）/ 右＝相場・天気・沈黙**
  にする。手記が組めない朝は左段が沈黙の表へ戻り、下段は#59以前の組みに畳まれる
  - **「載っているものは全部自分ごと」の例外**: 手記は全ユーザー横断の素材から書かれるため、
    購読していない銘柄名が一面に載りうる。格付けは相場欄と同じ**ガラス越しの景色**で、
    だから下段に置き、**本文中にリンクを張らず**、朱の縦帯が「観測所の手記であって台帳ではない」
    ことを示す。手記は**無署名**（記事の「（観測員）」は記者の署名、手記は紙そのものの声。
    実新聞のコラムも無署名が作法）
  - **購読ゼロの読者には出さない**。「観測域がありません」と告げる御購読の御案内（#65）の下に
    他人の観測域の随筆を刷るのは自己矛盾になる。判定は**読者自身の当日entriesを先に見る**
    （手記の行はグローバルなので、順序を誤ると購読ゼロの面にも出る）
  - 二態を区別する: 朝刊に記事があるのに手記が無い朝は**帯を畳んで**墨の看板＋休載の一行で
    報じ（生成失敗・cron未達のほか、全リリースが本文なし・見出しの無い要約のみ＝素材が組めず
    休載になった朝もここに倒れる。相場・沈黙の縮退と同じ文法。朱の縦帯は手記が実在する朝だけ
    立つ——帯を原寸で立てたまま休むと帯の丈だけ余白が残り欠落に見える）、
    当日リリース0件の朝（= entriesが空）は欄ごと出さない（一面が既に報じている）
- ラテ欄（#41）: 「JORR 本日の放送」の番組表と /radio への導線。局のメタは `RADIO_STATION_META`、
  時刻・番組名は `RADIO_PROGRAM_GUIDE`（`src/lib/radio.ts`）を読むだけで**取得ゼロ**＝
  Suspenseの外のシェルとして即時送出する。深夜便（nb）開局時はGUIDEと放送原稿を同時に更新する
- entriesの `lede`（前文）は #31 で追加したためoptional。欠落した旧行は前文なしで組み、
  翌朝cronのバックフィルが improved 判定で自動補完する
- 一面の「最大」決定則（`pickFrontPage`）: 破壊的変更 → 見出しあり → 要約あり → 新しい順。
  二番手は一面と別リポジトリから選ぶ
- 一面が記事にならない朝は**二態を区別する**（Issue #65。`LeadHoliday` / `LeadInvitation`）:
  観測域はあるが信号が無ければ休載（「静かな朝である」）、観測域そのものが空なら
  **御購読の御案内**を一面記事の体裁で組む
  - **購読の入口は星取帳（`/favorites?star=1`）一本**。主導線は朱の判子「星取帳を繰る」
    （購読面の扉と同じ札）、副導線は墨の判子「銘柄を検索する」
  - **トレンド面を購読導線に使わない**: トレンドは「直近30日に作成されたリポジトリ」なので
    購読しても続報がほぼ来ず、主要リポジトリはそもそも載らない＝入口として構造的に不適格。
    トレンド面の役目は相場観察のまま（相場欄の「（全表はトレンド面に）」は続き面の案内なので残す）
  - 案内は**記事の到着を約束しない**（登録した銘柄が静かな朝は休載になるため、
    約束してよいのは観測だけ）。縮刷版の空状態も同じ格付けで、購読ゼロのときだけ星取帳への扉を出す
  - 一面は Suspense 境界の内側なので、この面に**同一ページ Server Action を足さない**
    （導線は Link の遷移のみ。下記「レンダリング制約」）
- 縮退方針: **紙面は落ちない**。欄単位で休載・観測休止の枠に倒す（エラー境界へ全面では
  倒さない）。レート枠はプール別（core=短信・沈黙 / search=相場、天気はゲート外）なので
  縮退も欄別に起きる
- 相場欄の前日比（Issue #40、`composeMarket` + `loadStarHistories`）:
  - 数字の出所は `RepoStarSnapshot` の**実差分のみ**。差分が作れない銘柄に前日比風の数字は出さない
  - 基準日は紙面の号（`PaperDate.digestDay`）。号より新しい観測は使わないので、
    21:00 UTC の採取が走っても閲覧中の号の数字は動かない
  - 二段の縮退: 直近2観測が「当日と前日」でなければ `※` 付きの**直近観測比**、
    観測が1件以下（立ち上がり期間・新規トレンド銘柄）なら**日割**、`created_at` も無ければ「─」。
    遡れるのは `MARKET_DELTA_LOOKBACK_DAYS`（7日）まで（スナップショットはバックフィル不能で
    欠測が永久に残るため、古すぎる差は日次の数字として意味を失う）
  - 星数の列はトレンド検索（レンダー時刻）の値のまま。増減だけが朝6時の観測差であることは caption で断る
  - 履歴の引き当ては `src/lib/repo-key.ts` の `normalizeFullName`（採取側と**同じ1関数**。
    規則がずれると前日比が静かに欠ける）
  - スナップショットの読み取りに失敗しても相場欄は落とさない（全銘柄が日割へ縮退する）

深夜放送「JORR」（Issue #32、`/radio` = `src/app/(main)/radio/page.tsx`）:

- **AI呼び出しはゼロ**。原稿の素材は当日 `DailyDigest.entries`（朝刊）と、紙面が既に使っている
  観測値（お気に入りの最新リリース・API残量）の**読み取りのみ**。組み立ては `src/lib/radio.ts` の
  純関数で、ルールベースで日本語に読み下す
- **原稿は画面に出さない**。サーバーで組んだ `segments` はclient componentへpropsで渡すが、
  決してレンダーしない（放送は音にしか存在しない、がこの画面の主張そのもの）。
  読み上げ環境へは「受信中の局名」だけを `role="status"` で伝える
- 音はブラウザ標準のみ（声＝`speechSynthesis` / 空電・時報・チャイム＝WebAudio）で、
  **サーバー側の音声コストはゼロ**。音声一覧が空の環境では既定音声に委ね、
  `speechSynthesis` 自体が無い環境でも段落の間だけ進めて放送は止めない
- 帯は FM 76–95、局は 79.5（第一放送）/ 86.0（気象通報）/ 92.4（深夜便）。
  深夜便の本編（ソフトウェア史エピソード＝新AIコンテンツ型）は別Issueで、
  それまでは**放送休止の告知だけを流す**（実機の放送休止と同じ。開局時はsegmentsの差し替えで済む）
- 原稿の取得は **await しない**。筐体（ダイヤル・計器・ツマミ）を先に届け、番組はPromiseのまま
  client componentへ渡して後から解決させる（電源を入れるまで音は鳴らないので、原稿の到着が
  描画を待たせる理由がない）。そのため `loadPrograms` は**決してrejectしない**契約にしてある
  （RSC境界を越えたPromiseのrejectは「誰も待っていない例外」になるため）
- **縮退方針: 放送は落ちない**。素材が取れなければ休止告知に倒す（紙面の「欄単位で休載」と同じ思想）
  - 気象通報の沈黙の観測は**「観測してゼロ」と「観測できなかった」を必ず区別する**（`SilenceObservation`）。
    レート上限で最新信号を取れなかったときに「沈黙の記録はありません」と読むと、
    観測できていない事実を「異常なし」と**断言する嘘**になる（紙面の沈黙欄が観測休止に倒れるのと同じ縮退）。
    画面を見ずに聴く放送なので、聞き手には裏を取る手段が無いことに注意する
- お気に入りのリリース取得は `src/lib/latest-signals.ts` を紙面（`/`）と共有する。
  取得パラメータ（`perPage=5` / `maxPages=1`）が一致していることがNextのData Cache相乗りの条件で、
  ずれると `/` と `/radio` を続けて開くだけでGitHubへの実リクエストが倍になる
- 意匠は紙面の三色体系（紙・墨・朱）ではなく木目と琥珀。Issue #41 の「全画面を紙面意匠へ統一」の
  **意図的な例外**（一面は読むための紙、こちらは見ないで済ませるための機械）

購読面（Issue #42、`/favorites` = `src/app/(main)/favorites/page.tsx`）:

- **AI呼び出しはゼロ**。購読台帳（DB）・銘柄検索（GitHub Search）・星取帳（GitHubスター一覧）の三欄。
  紙面意匠で組み、Issue #41（全画面統一）のパイロット
- **スターの自動同期はしない**（選択式取り込みのみ）。理由は3つ:
  1. スターは「購読」でなく「しおり」の意味で押されることが多く、全量流入は「載っているものは
     全部自分ごと」という紙面の価値を毀損する
  2. お気に入り数はcronのGitHub取得量とAI呼び出し量に直結する（コスト形状が変わる）
  3. 双方向同期は削除の意味論が濁る
- スター一覧はユーザーOAuthトークンではなく**サーバーPATで公開スターのみ**読む（下記「GitHub API戦略」の
  制約に従う）。loginはセッションJWTに無いため、`Account.providerAccountId`（GitHubの数値ID）を
  `GET /user/{account_id}` でloginに解決してから `GET /users/{login}/starred` を引く
- 取り込みServer Action（`importStarredFavorites`）がクライアントから受け取るのは**リポジトリの数値IDのみ**。
  保存する owner/name/avatarUrl はサーバー側で再取得したスター一覧（canonical casing）から引き直す
  （手入力由来のcasing揺れを構造的に持ち込まない）。登録は `createMany({skipDuplicates})` で
  `addFavorite` のupsertと同じ「既存行不変・冪等」セマンティクス
- スター一覧の取得は `src/lib/starred.ts` を画面表示と取り込みactionで共有する。取得パラメータの一致が
  NextのData Cache相乗りの条件（`latest-signals.ts` と同じ注意）で、経路を分けると取り込みのたびに
  最大4リクエスト（login解決+3ページ）が再発する
- 星取帳は `?star=1` の**オプトイン表示**。既定表示のGitHub呼び出しはゼロで、検索も**送信式**
  （searchプールは30/min・フロア3と小さく、逐次検索は一人で枠を食い潰すため）
- 縮退方針は紙面と同じ「**面は落ちない**」: 欄単位で休載・観測休止に倒す。レート枠はプール別
  （core=星取帳 / search=銘柄検索）なので縮退も欄別に起きる
- 一面と違い、本文を**Suspenseでストリーミングしない**（意図的）: Suspense境界を含むページへの
  同一ページaction応答がクライアントへ届かず、サーバーは書き込み済みなのにUIだけが
  pendingで固まるため（詳細は `favorites/page.tsx` のコメント）。既定表示の本文は
  DB1クエリのみ＝GitHub呼び出しゼロなので、ブロッキングでも体感は変わらない
- 購読系action（`addFavorite` / `removeFavorite` / `importStarredFavorites`）の失効は
  `revalidateFavoriteViews()` ＝ お気に入りが映る5面の列挙（`/`・`/favorites`・`/trending`・
  `/radio`・`/repos/[owner]/[name]`）。`revalidatePath('/', 'layout')` は全ルートのfetchエントリが
  持つ暗黙タグを失効させ、action応答の再レンダーが無関係な画面のGitHubキャッシュ
  （login解決・スター一覧・検索）まで再取得していた（#42レビュー指摘3、#41で修正）
- 取り込みの失敗（スター一覧が引けない・入力不正）は**throwせず型付き結果**
  （`ImportStarredResult`）で返し、フォーム内の朱帯に縮退する。throwは面ごとエラー境界に落ち、
  本番ではメッセージもマスクされる（#42レビュー指摘2、#41で修正）

紙面意匠の全画面統一（Issue #41）:

- 全画面（一面・トレンド面・縮刷版・銘柄面・購読面・ログイン面・エラー境界）が
  `src/components/features/paper/paper.module.css` を**唯一の意匠辞書**として共有する。
  色変数（紙・墨・朱・罫）と書体（明朝/ゴシック）は `.backdrop` が宣言するため、
  どの面も必ず `.backdrop` の内側で組む（`:root` へは昇格させない。/radio＝木目の
  意図的例外を構造的に守るため）
- **ナビ規約**: グローバルヘッダーとハンバーガーは廃止。**上=一面への導線**（一面は耳ナビ、
  内面は題字のwordmark）、**下=奥付フルナビ**（`Colophon`。現在の面はリンクにせず
  `aria-current="page"`）。深夜放送への導線は一面のラテ欄が持つ
- 購読の操作は全面で購読判子（`SubscribeToggle`）に統一（旧FavoriteToggleは#41で廃止）
- エラー境界は `(main)/error.tsx` の1枚（紙面調の `ErrorState`: kanban「落丁」+ 判子「刷り直す」）
- ナビ規約のE2Eは `e2e/paper-nav.spec.ts`（旧 `mobile-nav.spec.ts` の後継）

## レンダリング制約: Suspense × 同一ページServer Action（Issue #47 の実測）

**同一ページのServer Actionを持つ画面にSuspense境界（ページ内・ルートを問わない）を置くと、
action応答がクライアントへ届かずUIが永久にpendingで固まる**（Next 16.2.10）。
サーバー側は書き込み・再レンダーまで完了しているのに、`useTransition` のpendingが解けない。

Issue #47 で**同一ビルド**に対し 画面の形状 × 輸送層 を各20試行（計240試行）実測した。
輸送層は `next start` の前段に自己署名TLSのリバースプロキシを置き、ALPNで切り替えた。

| 画面の形状                                     | Suspense境界 | 素のHTTP/1.1 | TLS+HTTP/1.1 | TLS+HTTP/2 |
| ---------------------------------------------- | ------------ | ------------ | ------------ | ---------- |
| `/favorites`（再レンダー＝DB1クエリ）          | **なし**     | **20/20**    | **20/20**    | **20/20**  |
| `/favorites?star=1`（＝GitHub最大4リクエスト） | **なし**     | **20/20**    | **20/20**    | **20/20**  |
| `/favorites` の本文をSuspenseで包んだ版        | ページ内     | **4/20**     | **5/20**     | **19/20**  |
| `/repos/[owner]/[name]`                        | ルート       | **12/20**    | **7/20**     | **20/20**  |
| `/trending`                                    | ルート       | **11/20**    | **12/20**    | **20/20**  |

- **境界の有無が主因子**。境界の無い形状は120/120成功、ある形状はHTTP/1.1で4〜12/20
- **「再レンダーが重いから」ではない**。境界なしのままGitHub取得を4本足しても60/60通る
- **prefetch本数とも相関しない**。最も落ちる `/repos/[owner]/[name]` の `<Link>` prefetchは
  12本しかなく、最多の購読面（46〜65本）は境界が無ければ通る
  ＝接続数上限の食い潰し（上流 vercel/next.js #96109 の説明）だけでは説明できない
- **輸送層は強い修飾要因**。h2なら19〜20/20まで戻る。TLS経由のHTTP/1.1が素のHTTP/1.1と
  同成績なので、改善はプロキシ挿入ではなく多重化そのものによる。
  ただし**h2でも消えない**（ページ内境界で1/20）ので「HTTP/1.1限定」では説明できない
- サーバー側は**240/240でコミット済み**。壊れるのはUIだけ
- actionのPOSTは**成功セルでも同じ時刻にabortされる**（送信〜30ms・応答ヘッダ〜50ms・abort〜70ms、
  UI更新は〜130ms）。サーバーが閉じない応答streamの後始末なので、`net::ERR_ABORTED` は症状ではない

**設計制約（#41 で全画面を紙面化する際も同じ）**: 同一ページでServer Actionを使う画面には
Suspense境界を置かない。`loading.tsx` によるルート境界も同じ扱い。ストリーミングしてよいのは
**同一ページのactionを持たない画面**（一面 `/` はこれに当たる。ログアウトは遷移なので該当しない）。
本番がHTTP/2でも例外にしない。この制約により認証画面群に `loading.tsx` は置かない
（Issue #49 で撤去。#41 で `(chrome)` グループ自体も廃止）。`/trending` と
`/repos/[owner]/[name]` と `/favorites` は購読判子を持つためブロッキングレンダー。
縮刷版（/digest）はactionを持たずストリーミング可だが、本文がDB1クエリのみで得るものが
無いためブロッキングのままにし、**Suspense境界を持つ面は一面 `/` だけ**に保つ（#41のユーザー裁定）。

**回帰ガード**: `e2e/favorite-toggle.spec.ts` が両画面で購読トグルの往復（押した直後に
表示が変わる）を検証する。E2Eは `next start` = HTTP/1.1 で回るので、境界を戻すと落ちる
（Issue #49 の実測: `--repeat-each=10` で境界ありは 13/20 が赤、撤去後は `npm run e2e` が
5回連続で緑）。**リロード後のDB確認では検出できない**（サーバー側は常に書き込み済み）ので、
押した直後の表示変化を見ること

## GitHub API戦略

- 認証: サーバー側PAT（読み取り専用・publicのみのfine-grained token）
- レート: 5,000req/h。`x-ratelimit-remaining` を監視し、閾値以下でGitHub呼び出しを控えキャッシュのみ返す
  - 残量の観測はレスポンス受信時なので、**同時に投げた分はフロア判定をすり抜けうる**（ベストエフォート）。
    並列数はページごとに定数で決め、ユーザー入力で増やせるようにしない
- キャッシュ: Nextの `fetch` に `next: { revalidate }` を指定
  - リリース一覧: 300s / リポジトリメタ: 3600s / トレンド検索・名称検索: 1800s
  - ログイン解決 `/user/{account_id}`: 3600s / スター一覧 `/users/{login}/starred`: 300s（Issue #42）
  - 例外: cron経路だけは `no-store`（`FreshOption` の `fresh`）。digest cronのリリース取得は窓の
    正確性のため（Issue #36）、星数採取のリポジトリメタ・トレンド検索は訂正不能な点データを
    古い観測で焼き付けないため（Issue #39）。画面系の経路では使わない
- 取得量は画面の表示件数に合わせる（`fetchReleases` の `perPage` / `maxPages`）
  - 紙面（/）: 最新信号だけ使うが `per_page=5` の1ページ（詳細画面とのfetchキャッシュ共有を保つ）
  - リポジトリ詳細: 履歴を全件見せるため既定（`per_page=100` × 最大3ページ）
  - スター一覧: `per_page=100` × 最大3ページ = 300件で打ち切り（選択取込の実用上限。
    取り込みactionの受理上限 `STARRED_IMPORT_MAX` から導出）/ 名称検索: `per_page=10` 固定
- 紙面はシェル（題字・日付行・奥付。同期計算のみ）を即時送出し、本文を `<Suspense>` で
  ストリーミングする。お気に入り全件のリリース取得がページ全体をブロックしないようにするため
- レート残量の観測用に `GET /rate_limit` を使う（`fetchRateLimit`、revalidate 60秒。
  このエンドポイントはレート枠を消費しない）。**フロア遮断ゲートの外**に置き、応答を残量観測に
  流さない: 残量を報じる関数が残量枯渇で死なない・遮断済みプロセスの観測を健全な値で
  上書きして遮断を解除しない、の2点のため
- **依存関係の無い取得は直列に await しない**（待ち時間が加算されるため）。`src/lib/github/concurrent.ts` の
  `settle` で包んで `Promise.all` にまとめ、使う直前に `unwrapSettled` で取り出す
  - リポジトリ詳細: リポジトリメタ / リリース一覧 / お気に入り判定（Prisma）を同時に投げる。
    リポジトリが404ならリリースの結果は成功・失敗とも捨てる（`unwrapSettled` を呼ばない）
  - トレンド: トレンド検索とお気に入り一覧（Prisma）を同時に投げる
  - レート上限（`GitHubRateLimitError`）だけは `RATE_LIMITED` 番兵に変換して縮退表示に落とす。
    それ以外の例外は握りつぶさずそのまま投げ直す
- ユーザーのOAuthトークンは使わない（スコープ管理が複雑になるため。プライベートリポ対応はスコープ外）

## セキュリティ規約

- Server Actionは冒頭で `await auth()` を検証。未認証は即エラー
- 公開エンドポイント一覧（ここに無いものは全て認証必須）:
  - `GET/POST /api/auth/*` （Auth.js。CSRF検証はAuth.js内蔵）
    - `AUTH_REDIRECT_PROXY_URL` が自ドメインを指すとき、本番の `/api/auth/callback/*` は
      `state` に含まれる origin へ折り返す**中継**も兼ねる（→「プレビュー環境（認証とDB）」）。
      state は `AUTH_SECRET` で署名・暗号化されており、**復号できない state は折り返さない**ため、
      任意のURLへリダイレクトさせる踏み台にはならない
  - `/login` のsignIn Server Action（GitHub OAuthへのリダイレクトのみ。実処理はAuth.js側）
  - `signOutAction`（`src/app/actions/auth.ts`。紙面奥付の「退勤」。自セッションの破棄のみで副作用なし）
  - `GET /api/cron/digest` （`Authorization: Bearer ${CRON_SECRET}` を検証）
- 上流APIのエラー本文をクライアントへ透過しない（汎用メッセージに丸め、詳細はサーバーログ）
- LLMプロンプトへの入力はサーバーで取得したデータのみ

## DB スキーマ方針

`prisma/schema.prisma` 参照。ポイント:

- JWT戦略のため `Session` / `VerificationToken` テーブルは持たない
- `ReleaseSummary` はTTL無し・`cacheKey` unique
  - 構造化列（`headline` / `lede` / `hasBreaking`）は `promptVersion` 2 以降の行にのみ入る。
    既存行・縮退保存した行は null のままで、表示は `summary`（要点3行）へフォールバックする
  - `section`（分野看板）は `promptVersion` 4 以降の行にのみ入る（#58）。旧世代・許可リスト外は null
    ＝ 看板なし表示。owner/repo 列は生の表記のまま保存されるため、近号文脈のクエリは
    insensitive で引く（`ensureReleaseSummary` 内）
- `DailyDigest` は朝刊化（Issue #30）以降 `entries`（Json、`src/lib/digest.ts` の `digestEntriesSchema` 準拠）
  のみを書く。`content` / `model` は朝刊化以前の行（LLM生成テキスト）の表示用に nullable で残し、
  表示側は entries が無い・検証に通らない行だけ `content` のテキスト表示へフォールバックする
  - entries内の `lede` は #31 で追加したためoptional（欠落＝#31以前の行。`entryEquals` は
    欠落とnullを同一視し、バックフィルの improved 判定で自動補完される）
  - entries内の `section` も同じ作法で #58 で追加（optional・欠落≡null）。旧要約行の section は
    null のままなので旧朝刊が improved 扱いになることはなく、要約行が section を得た場合のみ補完される
- `DailyColumn` は観測手記（Issue #59）。`cacheKey` unique が「1日1本」の担保そのもので、
  `date` は帰属日（`DailyDigest.date` と同じ規則）。**userId を持たない**——素材が全ユーザーの
  お気に入りの和なので読者ごとには作らず、AI呼び出しを日数にのみ比例させるため。
  TTL無しで**既存行は再生成しない**（旧世代の手記が縮刷版に残るのは新聞のアーカイブとして正しい）。
  `@@index([date])` は縮刷版の範囲引き当て用
- `RepoStarSnapshot` は星数の日次スナップショット（Issue #39）。`@@unique([fullName, date])` で
  同日の再採取を upsert に畳む。`fullName` は小文字正規化済み・`date` は収集窓の終端のUTC日付
  - **バックフィル不能**（過去日の星数はGitHub APIから取れない）。収集開始日より前と、採り逃した日は
    永久に欠測になるため、表示側（別Issue）は欠測を前提に組む
  - 行数は銘柄数（トレンド上位 + ユニークお気に入り）にのみ比例し、ユーザー数には比例しない
- スキーマ変更は必ず `prisma migrate dev`（履歴を残す）

## E2Eの方針

`npm run e2e` は `build → start` した本番相当の成果物（3100番）に対して Playwright を
mobile(375px) / desktop の2プロファイルで実行する。認証必須画面もカバー対象（Issue #16）。
同じ成果物を 3102番（coreプール）と 3103番（searchプール）でもう2プロセス起動し、
レート上限の縮退表示だけをそこで検証する（→「レート上限（縮退表示）の検証」）。
CIの `E2E (Playwright)` ジョブは**必須status check**であり、赤いままmainへマージできない
（→「デプロイ / 必須チェック（ブランチ保護）」）。

**外部APIは一切叩かない。** 認証必須画面のデータ取得はServer Component / Server Actionからの
サーバー側fetchであり、Playwrightの `page.route()` では捕まえられないため、次の3点で担保する。

| 対象           | 方針                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------- |
| GitHub API     | `GITHUB_API_BASE_URL` を `e2e/mock-github/server.mjs`（3101番）へ向ける                      |
| Gemini API     | AI要約はボタン押下でのみ発火するため、スモークでは押さない                                   |
| アバター画像等 | `/_next/image` と `/_vercel/*` をブラウザ側でスタブし、`next/image` のサーバー側取得を止める |

加えて `e2e/fixtures.ts` が **localhost以外へのリクエストを検出したらテストを落とす**ガードを
全テストに掛けており、回帰で外部通信が復活したら気づけるようにしている。

### 認証（セッションの作り方）

`next-auth/jwt` の `encode` でセッションJWTを署名し、`authjs.session-token` Cookie を
Playwrightから注入する。**アプリコードに認証バイパスの分岐は一切追加しない**（不変条件1）。

署名鍵は `e2e/constants.ts` の `E2E_AUTH_SECRET` を `playwright.config.ts` の
`webServer.env` でサーバーへ渡して一致させる。Next.jsは既に `process.env` にある値を
`.env.local` で上書きしないため、ローカルでもCIでも同じ鍵になる。

### DB

開発用DBを汚さないよう、E2Eは専用DB（既定 `repo_radar_e2e`、`E2E_DATABASE_URL` で変更可）を使う。
`e2e/global-setup.ts` が `prisma migrate deploy` を実行し、テストが期待する固定データを投入する。
`Account` 行（provider=github、`E2E_GITHUB_ACCOUNT.providerAccountId`）もここでシードする —
購読面の星取帳がloginをこの行から解決するため（Issue #42）。
シードするお気に入りは11件（`e2e/constants.ts`。10件+沈黙検証用の `silent-*`）で、
紙面のストリーミングを実サイズで踏む。ダイジェストは旧形式・朝刊形式の履歴に加えて
**当日窓と翌日窓の2日分**（`E2E_TODAY_DIGEST_ENTRIES`）をシードし、一面の検証を
21:00 UTC境界跨ぎに関係なく決定的にする（窓計算は `@/lib/digest-window` を直接importして共有）。
CIは e2e ジョブの `services.postgres` が同じ構成のDBを立てる。

モックサーバーのリリース日付は**起動時からの相対日付**で返す（固定日付だと実時間の経過で
紙面の短信（60日以内）から静かに消え、半年後に全件が沈黙の記録（180日超）へ雪崩れ込むため）。
例外として `silent-*` ownerだけは数年前の固定日付を返し、沈黙の記録の「一年超は太字」を
永続的に検証できるようにする。`GET /rate_limit` は常に4,999/5,000（=晴）を返す。

購読面（Issue #42）向けのモック:

- `GET /user/:id` は `MOCK_GITHUB_E2E_ACCOUNT_ID` に一致したときだけloginを返し、他は404
  （login解決の404経路も決定的に踏める）。`GET /users/:login/starred` は一致loginに
  `data/starred.json`（シード済みお気に入りとの重複1件・375px検証用の長銘柄を含む）を返す
- 検索モックはクエリの**平叙トークン**（`:` を含まない語）を銘柄名の部分一致に使う。
  平叙トークンが無いクエリ（トレンド・相場の `created:>...` 系）は従来どおり全件を返すため、
  既存アサーション（トレンドの件数・相場の銘柄）は影響を受けない
- 平叙トークンが `minted` で始まる場合は**その名前の合成銘柄を鋳造して返す**。
  購読→解約の往復テストが実行ごとに一意な銘柄を使い、シードデータや他テストの
  アサーションに触れないための仕掛け（`slow`/`ratelimited` ownerの一意化と同じ理屈）

### 並列取得の検証

モックサーバーは owner が `slow` で始まるリクエストの応答を意図的に遅らせ（`SLOW_RESPONSE_MS`）、
開始・終了時刻を記録して `GET /__requests?owner=...` で返す。リポジトリ詳細のE2Eはこの時刻から
「リリースの取得開始 < リポジトリメタの応答完了」を検証しており、直列に戻すと落ちる。
画面の表示時間ではなくリクエストの時刻で判定するため、実行環境の速度に左右されない。
ownerは実行ごとに一意にする（Nextのfetchキャッシュに当たるとリクエスト自体が発生しないため）。

### レート上限（縮退表示）の検証

モックサーバーは owner が `ratelimited` で始まるリクエストに対し、応答は正常系のまま
`x-ratelimit-remaining: 0`（フロア未満）を返す。アプリは残量を**次の呼び出しの手前**で見るため、
この応答を踏んだ時点ではまだ成功し、以降のcore呼び出しが `GitHubRateLimitError` で遮断される。
`e2e/rate-limit.spec.ts` はこれを踏ませてから、リポジトリ詳細（全面Notice）と
ダッシュボード（部分Notice）の縮退表示を検証する。

**専用インスタンス（3102番）で実行する理由**: レート残量は `src/lib/github/client.ts` の
モジュール状態（プロセス単位）で、遮断はfetchの手前で起きる。つまり一度フロア未満を観測すると
リクエスト自体が飛ばなくなり残量が更新されないため、**高残量の応答を踏ませても回復できない**。
プロセスを分けることで、実行順やworkerの割り当てに関係なく3100番のテストを巻き込まない。
3102番は同じビルド成果物を `next start` するだけで、追加のビルドは発生しない
（Playwrightは `webServer` を配列順に起動する）。

**searchプールの縮退は 3103番**で検証する（Issue #42）。購読面の検索欄は自由語のため、
`ratelimited-` で始まる検索語で「残量0を観測させる1訪目 → 遮断される2訪目」を作れる
（Issue #23 時点のトレンドは `language` が許可リストでこのURLを作れず範囲外だった）。
3102番に同居させないのは、3102番の紙面テストが「coreが枯れても相場（searchプール）は
生きている」というプール分離を恒久的にアサートしており、searchを枯らすと壊れるため。

### ストリーミング中の測定

ページ内 `<Suspense>` のフォールバック（スケルトン）には `aria-busy="true"` を付ける。
`expectNoHorizontalOverflow` はこれが全て消えるまで待ってから測る。スケルトン表示中に測ると
本来のコンテンツの横スクロールを見逃すため（不変条件7の検知漏れになる）。

## デプロイ

- アプリ: Vercel（mainへのpushで自動デプロイ）
- マイグレーション: GitHub Actions `migrate.yml` が main への push 時に
  `prisma migrate deploy` を実行（`DIRECT_URL` を使用）
- Cron: Vercel Cron → `/api/cron/digest`（`vercel.json` で定義、Phase 5で追加）

### プレビュー環境（認証とDB）

プレビューデプロイのURLはPRごとに変わるため、GitHub OAuth Appのコールバックには登録できない。
そのため以前は**プレビューで認証必須画面に到達できず**、紙面の実際の見え方をマージ前に
確認する手段が無かった（Issue #40 で判明、#54 で解消）。

**認証**: Auth.js v5 のリダイレクトプロキシ（`AUTH_REDIRECT_PROXY_URL`）を使う。
OAuth Appのコールバックは**本番ドメイン1つのまま**で、本番の `/api/auth` が折り返しを代行する。

| 側         | `isOnRedirectProxy`   | 挙動                                                                                                                   |
| ---------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| プレビュー | false（origin不一致） | `redirect_uri` をプロキシURLへ差し替え、自分のコールバックURLを `state.origin` に載せる                                |
| 本番       | true（origin一致）    | 受けた `state` を復号し、origin が自分と違えばそこへ折り返す。自分のログインは `state.origin` を載せないので従来どおり |

判定は `new URL(redirectProxyUrl).origin === リクエストのorigin` の一致だけで行われる
（`@auth/core/lib/init.ts`）。つまり `AUTH_REDIRECT_PROXY_URL` は
**Preview と Production の両方のスコープに同じ値が要る**。Production に無いと本番は
折り返さず自分でcodeを消費しにいき、PKCEの `code_verifier` Cookie はプレビュー側の
ドメインにあるため `InvalidCheck: pkceCodeVerifier value could not be parsed` で落ちる
（Issue #54 の実機検証で確認。Preview のみ設定した状態で再現した）。

本番自身のログインは、`state` チェックが1つ増える以外は従来どおり成立する
（`redirectProxyUrl` があると `checks` に `state` が足される。本番は自分のoriginへ
Cookieを置いて自分で検証するため閉じている。折り返しの分岐には `state.origin` が
自分と異なるときしか入らない → `callback/index.ts:73-75`）。

`trustHost` は Vercel 上では `VERCEL` 環境変数から自動でtrueになるため、コードでの指定は不要。

**DB**: プレビューの `DATABASE_URL` / `DIRECT_URL` は固定の**preview専用Supabaseプロジェクト**を指す。
未マージのコード・プロンプトがTTL無しの本番キャッシュへ書く経路を塞ぎ、`promptVersion` が刻む
世代の純度を守るため（→「AIコスト設計」）。

#### 設定手順（Vercel / Supabase ダッシュボード）

1. Supabase で preview 用プロジェクトを新規作成（無料枠）
2. Vercel → Settings → Environment Variables に設定する
   - `AUTH_REDIRECT_PROXY_URL` = `https://repo-radar-sigma.vercel.app/api/auth`
     を **Preview と Production の両スコープに**（上記のとおり本番が折り返す側になるため）
     （**末尾にスラッシュや改行を付けない**。Auth.jsが `${この値}/callback/github` と
     単純連結するため、`//callback/github` や `%0A/callback/github` になり、
     GitHubの完全一致照合から外れて
     「redirect_uri is not associated with this application」になる。
     `new URL()` は改行を黙って除去するのでZodの `.url()` では捕まらない ——
     `env.ts` 側で trim + 末尾スラッシュ除去をしているが、値としても付けない）
   - `DATABASE_URL` = preview Supabase の Transaction Pooler（6543）※ **Preview スコープのみ**
   - `DIRECT_URL` = preview Supabase の Direct（5432）※ **Preview スコープのみ**。
     `migrate deploy` が使うため必須

3. `AUTH_SECRET` が Production と Preview で**同一値**であることを確認する。
   プレビューが署名した `state` を本番が復号する構図のため、分かれていると静かに失敗する
4. `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` も Production と**同一値**であることを確認する。
   プレビューの認可リクエストは `redirect_uri` に本番コールバックを載せて飛ぶので、
   ローカル用（localhostコールバック）の別OAuth Appの値が入っていると GitHub 側で弾かれる
5. `AUTH_URL`（および旧名 `NEXTAUTH_URL`）が Preview スコープに**無い**ことを確認する。
   この2つは `env.ts` を通らず Auth.js が `process.env` から直接読む変数で
   （`next-auth/lib/env.js` の `reqWithEnvURL`）、リクエストURLを丸ごと上書きするため
   プレビューのorigin判定が壊れる。リポジトリ側には存在しないので、確認先はVercelのみ
6. preview DB の初期化: **ローカルのリポジトリルートから**、preview Supabase の
   Direct接続（5432）を指して一括適用する。`.env` は書き換えず、そのコマンドにだけ渡す
   （書き換えると開発DBの向き先が変わり、戻し忘れが事故になる）:

   ```powershell
   # 別のPowerShellウィンドウで実行する（$env: はセッションに残るため）
   $env:DATABASE_URL='<preview Supabase の Direct 5432 接続文字列>'
   $env:DIRECT_URL=$env:DATABASE_URL
   npx prisma migrate status   # 接続先と未適用の件数を目視してから
   npx prisma migrate deploy
   ```

   `migrate deploy` が使うのは `directUrl` だが、`prisma/schema.prisma` の datasource が
   `url` も解決するため両方に値が要る。本番も同じ形（`migrate.yml` は `DATABASE_URL` /
   `DIRECT_URL` の両方に `PROD_DIRECT_URL` を渡している）。
   以後は**スキーマ変更を含むPRのときだけ**同じ手順を当てる（CI化は必要になってから）

7. **環境変数の追加・変更は実行中のデプロイには反映されない。**
   対象環境をRedeploy（コード変更は不要）して初めて効く。
   `AUTH_REDIRECT_PROXY_URL` は両スコープに入れるので、**Preview と Production の
   両方をRedeployする**（本番だけ古いままだと折り返しが起きず `InvalidCheck` で落ちる）

#### 既知の制約

- Vercel Cron は production でのみ走るため、preview DBに朝刊は自動生成されない（紙面は休載表示）
- 固定preview DBはPR間でスキーマを共有する。並行するスキーマ変更PRが常態化したら
  Supabase Branching（Proプラン・PRごとに隔離DB）へ移行する
- Deployment Protection が Preview に掛かっていると、preview URL への到達自体が阻まれる

### 必須チェック（ブランチ保護）

main はルールセット `protect-main` で保護されており、PR必須 + non-fast-forward に加えて
次の3つのstatus checkが**すべて成功するまでマージできない**（いずれも `.github/workflows/ci.yml` のジョブ名）。

| context                   | ジョブ   | 主な守備範囲                                                                        |
| ------------------------- | -------- | ----------------------------------------------------------------------------------- |
| `Lint / Typecheck / Test` | `checks` | ESLint・Prettier・型・Prismaスキーマ・ユニットテスト                                |
| `Build`                   | `build`  | プロダクションビルド                                                                |
| `E2E (Playwright)`        | `e2e`    | 375px横スクロール（不変条件7）・fetch並列化・認証必須画面のスモーク・外部通信ガード |

`E2E (Playwright)` は 2026-07-30 に追加した（Issue #22）。ルールセットの作成が
E2EジョブのCI追加（Issue #12）より前だったため必須チェックに入っておらず、
E2Eだけが検知できる回帰がCI赤のままマージできる状態だった（docs/AUDIT-2026-07.md W1）。

**ジョブ名を変えるときは必須チェックのcontext名も同時に更新する。**
不一致になると「永遠に来ないチェック」を待ち続けてマージが恒久ブロックされる。
