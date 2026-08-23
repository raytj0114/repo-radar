// E2Eの固定値。playwright.config.ts / global-setup.ts / fixtures.ts / 各specで共有する。
// ここを唯一の出所にすることで「サーバー側の設定」と「テスト側の期待値」がずれないようにする。

import { digestWindowFor } from '@/lib/digest-window';

/** アプリ本体。dev（3000番）と衝突させないE2E専用ポート */
export const APP_PORT = 3100;
export const APP_BASE_URL = `http://localhost:${APP_PORT}`;

/** GitHub APIのモックサーバー。サーバー側からのみ参照されるためブラウザは触らない */
export const MOCK_GITHUB_PORT = 3101;
export const MOCK_GITHUB_BASE_URL = `http://127.0.0.1:${MOCK_GITHUB_PORT}`;

/**
 * レート上限の縮退表示を検証する専用のアプリインスタンス（Issue #23）。
 * レート残量（`src/lib/github/client.ts` の `rateLimitRemaining`）はモジュール状態であり、
 * フロア未満を一度観測するとそのプロセスの以降の全core呼び出しが遮断される。
 * しかも遮断はfetchの手前で起きるため、**高残量の応答を踏ませても回復できない**
 * （リクエスト自体が飛ばないので残量が更新されない）。
 * そのため縮退の検証だけを別プロセスに隔離し、3100番のテストを一切巻き込まないようにする。
 * 同じビルド成果物を `next start` するだけなので、追加のビルドは発生しない。
 */
export const RATE_LIMIT_APP_PORT = 3102;
export const RATE_LIMIT_APP_BASE_URL = `http://localhost:${RATE_LIMIT_APP_PORT}`;

/**
 * searchプールの縮退表示専用のインスタンス（Issue #42。購読面の検索欄）。
 * 3102番に同居させないのは、3102番の紙面テストが「coreが枯れても相場（searchプール）は
 * 生きている」というプール分離を恒久的にアサートしており、searchを枯らすと壊れるため。
 */
export const SEARCH_RATE_LIMIT_APP_PORT = 3103;
export const SEARCH_RATE_LIMIT_APP_BASE_URL = `http://localhost:${SEARCH_RATE_LIMIT_APP_PORT}`;

/**
 * E2E固定のAuth.js署名鍵。playwright.config.ts の webServer.env でサーバーへ渡し、
 * テスト側は同じ値でセッションJWTを署名する。
 * Next.jsは既にprocess.envにある値を .env.local で上書きしないため、
 * ローカル（.env.localあり）でもCI（ダミー値）でも必ずこの値になる。
 */
export const E2E_AUTH_SECRET = 'e2e-dummy-auth-secret';

/** Auth.js v5 のセッションCookie名。httpsではないため `__Secure-` プレフィックスは付かない */
export const SESSION_COOKIE_NAME = 'authjs.session-token';

/**
 * E2E専用データベース。開発用の `repo_radar` を汚さないよう別DBを使う。
 * ローカルは docker compose の Postgres、CIはサービスコンテナを指す。
 */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:password@localhost:5432/repo_radar_e2e';

/** 画像はnext/imageの最適化経由になるため、avatarUrlはnullにして外部取得の経路自体を減らす */
export const E2E_USER = {
  id: 'e2e-user',
  name: 'E2Eテストユーザー',
  email: 'e2e@example.com',
} as const;

/**
 * 購読ゼロの読者（Issue #65 の御購読の御案内）を踏むための第二のユーザー。
 * `E2E_USER` の11銘柄を解約すると紙面・銘柄面の他specのアンカーが崩れるため、
 * 観測域が空の面は必ずこのユーザーで見る。
 * Account行は持たせない（星取帳は 'no-account' の休載に倒れるが、
 * 検証するのは「深リンクが購読面の星取帳へ着くこと」までなので足りる）
 */
export const E2E_EMPTY_USER = {
  id: 'e2e-empty-user',
  name: '購読ゼロの読者',
  email: 'e2e-empty@example.com',
} as const;

/**
 * シードするお気に入り。モックサーバーはowner/nameをURLから読んで応答を組み立てるため、
 * ここに何を並べてもリポジトリ詳細・ダッシュボードは成立する。
 * 2件目は「実在しうる長さ」のリポジトリ名で375px幅のtruncateを踏ませる。
 * 10件あるのはダッシュボードのストリーミング（Issue #5 のDoD「お気に入り10件の状態」）を
 * 実サイズで踏むため。1リポジトリ1リクエストなので増やしてもモックへの負荷は線形。
 */
export const E2E_FAVORITES = [
  { owner: 'vercel', name: 'next.js' },
  { owner: 'octocat', name: 'observability-dashboard-toolkit' },
  { owner: 'facebook', name: 'react' },
  { owner: 'microsoft', name: 'typescript' },
  { owner: 'prisma', name: 'prisma' },
  { owner: 'vitest-dev', name: 'vitest' },
  { owner: 'tailwindlabs', name: 'tailwindcss' },
  { owner: 'colinhacks', name: 'zod' },
  { owner: 'pmndrs', name: 'zustand' },
  { owner: 'nextauthjs', name: 'next-auth' },
  // 紙面「沈黙の記録」（180日超・一年超は太字）を決定的に踏むための1件（Issue #31）。
  // モックサーバーはこのownerのリリースだけ数年前の日付で返す
  { owner: 'silent-archive', name: 'legacy-parser' },
] as const;

/**
 * 紙面「沈黙の記録」の検証用。このプレフィックスで始まるownerのリリースは、
 * モックサーバーが数年前の固定日付で返す（他のownerはサーバー起動時からの相対日付）。
 * 相対日付にしたのは、固定日付だと実時間の経過で短信（60日以内）から静かに消え、
 * 半年後に全リポジトリが沈黙の記録へ雪崩れ込む時限爆弾になるため
 */
export const SILENT_OWNER_PREFIX = 'silent';

/**
 * シードするダイジェスト（朝刊化以前の旧形式 = contentのみ）。旧データの表示互換を検証する。
 * 日付を過去に固定することで、「本日分は未生成」のNoticeが必ず出る決定的な状態を作る。
 */
export const E2E_DIGEST = {
  date: '2026-07-01',
  content:
    'vercel/next.js に v16.2.0 がリリースされ、Turbopackのビルド性能改善とApp Routerのキャッシュ制御の見直しが入りました。octocat/observability-dashboard-toolkit は依存関係の更新のみです。',
} as const;

/**
 * シードするダイジェスト（朝刊形式 = entries）。`src/lib/digest.ts` の digestEntriesSchema と
 * 同じ形にする（ずれると画面は旧形式へフォールバックし、カードのアサーションが落ちて気づける）。
 * 2件目は「実在しうる長さ」のリポジトリ名 + 本文なし（noteless）で、375pxのtruncateと
 * 「リリースノートなし」表示を同時に踏む。3件目は要約の生成失敗（noteless=false・summary=null）で、
 * 「要約を生成できませんでした」表示を踏む（Issue #36 指摘2）。
 * 総括は「3リポジトリ・3リリース（うち破壊的変更1件）」になる。
 */
export const E2E_DIGEST_ENTRIES = {
  date: '2026-07-02',
  entries: [
    {
      owner: 'vercel',
      repo: 'next.js',
      fullName: 'vercel/next.js',
      tagName: 'v16.1.0',
      releaseName: 'v16.1.0',
      publishedAt: '2026-07-02T03:00:00Z',
      headline: 'Turbopackがビルド既定に',
      summary:
        '・Turbopackが既定のビルドになった\n・App Routerのキャッシュ制御を刷新\n・画像最適化のメモリ使用量を削減',
      hasBreaking: true,
      noteless: false,
    },
    {
      owner: 'octocat',
      repo: 'observability-dashboard-toolkit',
      fullName: 'octocat/observability-dashboard-toolkit',
      tagName: 'v2.4.1',
      releaseName: null,
      publishedAt: '2026-07-01T22:30:00Z',
      headline: null,
      summary: null,
      hasBreaking: null,
      noteless: true,
    },
    {
      owner: 'prisma',
      repo: 'prisma',
      fullName: 'prisma/prisma',
      tagName: 'v7.2.0',
      releaseName: '7.2.0',
      publishedAt: '2026-07-01T21:15:00Z',
      headline: null,
      summary: null,
      hasBreaking: null,
      noteless: false,
    },
  ],
};

/**
 * 創刊後の号（帰属 2026-08-01 = 発行朝 2026-08-02 = 創刊日 = 第一号。Issue #67）。
 * 合本行の「第N号」表記と「創刊前の保存記録」区分の境界を検証する。
 * 固定日付なので実行日が進んでも必ず過去に留まり、当日号の除外に巻き込まれない。
 * 2件目は headline 無し（旧世代フォールバック = タグ名が見出しに立ち、細字行は fullName のみ）。
 * 総括は「2リポジトリ・2リリース（うち破壊的変更1件）」（他号の総括と重複させない）
 */
export const E2E_FOUNDED_DIGEST_ENTRIES = {
  date: '2026-08-01',
  entries: [
    {
      owner: 'vercel',
      repo: 'next.js',
      fullName: 'vercel/next.js',
      tagName: 'v16.3.0',
      releaseName: 'v16.3.0',
      publishedAt: '2026-08-01T12:00:00Z',
      headline: '画像最適化、全面刷新',
      summary:
        '・画像最適化パイプラインを全面刷新した。\n・旧APIは撤去された。\n・移行には設定の書き換えが要る。',
      hasBreaking: true,
      noteless: false,
    },
    {
      owner: 'octocat',
      repo: 'observability-dashboard-toolkit',
      fullName: 'octocat/observability-dashboard-toolkit',
      tagName: 'v2.5.0',
      releaseName: null,
      publishedAt: '2026-08-01T09:00:00Z',
      headline: null,
      summary: null,
      hasBreaking: null,
      noteless: true,
    },
  ],
};

/**
 * 「当日の朝刊」の帰属日（YYYY-MM-DD）。アプリと同じ窓計算（digest-window.ts は
 * prisma/envに依存しない純関数モジュールなのでE2E側から直接importできる）。
 * `dayOffset` は窓終端からの日数（+1 = 翌日の窓）
 */
export function e2eDigestDay(dayOffset = 0, now = new Date()): string {
  const end = digestWindowFor(now).end;
  end.setUTCDate(end.getUTCDate() + dayOffset);
  return end.toISOString().slice(0, 10);
}

/**
 * 紙面の一面・二番手を検証するための「当日の朝刊」entries（Issue #31）。
 * global-setup が当日窓と翌日窓の2日分をこの内容でシードする。翌日分も入れるのは、
 * global-setupとテスト実行の間に21:00 UTC境界を跨いでも一面が休載にならないため。
 * 1件目（破壊的変更・headline/lede付き）が一面、2件目が二番手に選ばれる想定
 * （src/lib/paper.ts の pickFrontPage の決定則）。
 * 文言は E2E_DIGEST_ENTRIES（2026-07-02の履歴シード）と重複させない。
 * summary は promptVersion 3 の保存形式（行頭「・」・句点で終わる完全文・最終行は解釈）。
 * 一面は最終行を◇で区切って末尾の一段に組むため（Issue #57・#66）、この形が崩れると
 * 組み順の検証が回らない
 */
export const E2E_TODAY_DIGEST_ENTRIES = [
  {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
    tagName: 'v16.4.0',
    releaseName: 'v16.4.0',
    publishedAt: '2026-08-02T03:00:00Z',
    headline: 'キャッシュ既定、静かに反転',
    lede: '米Vercel社は未明、v16.4.0を公開した。ビルドキャッシュの既定値を反転させる変更が柱である。',
    summary:
      '・ビルドキャッシュの既定値が反転し、全ビルドで有効になった。\n・PPRが安定版へ昇格した。\n・独自キャッシュ戦略を組む現場では二重化に注意が要る。',
    hasBreaking: true,
    noteless: false,
  },
  {
    owner: 'prisma',
    repo: 'prisma',
    fullName: 'prisma/prisma',
    tagName: 'v7.4.0',
    releaseName: '7.4.0',
    publishedAt: '2026-08-02T01:00:00Z',
    headline: 'TypedSQL、複数スキーマへ',
    lede: 'Prismaは7.4.0でTypedSQLのマルチスキーマ対応を果たした。',
    // 二番手の分野看板（Issue #58）。モック02-broadsheetと同じ「データ基盤」で組版を検証する。
    // 一面（1件目）には看板を出さないため section を持たせず、欠落の後方互換も同時に踏む
    section: 'データ基盤',
    summary:
      '・TypedSQLがマルチスキーマ構成に対応した。\n・接続プール枯渇時の診断ログが詳細になった。\n・複数データベースを跨ぐ現場の型安全が一段進んだ。',
    hasBreaking: false,
    noteless: false,
  },
];

/**
 * 観測手記（Issue #59）の本文。DailyColumn はユーザーに紐づかないので、
 * global-setup は日付ごとに1本だけシードする（当日窓・翌日窓・過去号の3本）。
 *
 * 文言の制約: 紙面・縮刷版の既存アサーション（「二番手」「第一号」「晴」「休載」など）と
 * 衝突する語を混ぜないこと。手記は一面の下段と縮刷版の両方に出るため、
 * 部分一致や toHaveCount(1) を静かに壊しうる。
 */
export const E2E_TODAY_COLUMN =
  '削除の記事ばかりが並んだ朝である。既定値をひとつ裏返す判断には、それを使っていた誰かの手元を壊す覚悟が要る。裏返した側は一行の移行で済むと書き、受け取った側は自分の設定を読み直すところから始める。同じ変更でも、書く側と読む側で朝の長さがまるで違う。\n足す告知は易しく、消す告知は難しい。前者は誰の朝も壊さないが、後者は必ず誰かの手順を止める。設計の後悔がいちばん正直に出るのは、いつも消す側の欄だ。積み上げた機能の一覧より、削った一行のほうがその道具の来歴をよく語る。';

/**
 * 連載「依存の系譜」（Issue #60）。RepoHistory はユーザーに紐づかず永久不変なので、
 * global-setup は**1本だけ**シードする——総数1なら日替わり再掲の modulo が常に0で、
 * セットアップとテスト実行の間に 21:00 UTC 境界を跨いでも同じ回が出る（決定性の担保）。
 * 文言の制約は手記（E2E_TODAY_COLUMN）と同じ: 既存アサーションと衝突する語を混ぜない。
 */
export const E2E_REPO_HISTORY = {
  fullName: 'octocat/observability-dashboard-toolkit',
  title: 'observability-dashboard-toolkit——計器盤の若い歳月',
  content:
    '観測基盤の道具として生まれた。最初のタグからいくらも経たないうちに刻みは細かくなり、計器盤の語彙がひとつずつ増えていった。\n節目はいつも表示の側でなく取り込みの側に来た。数字を集める配管が組み替わるたび、タグの並びに短い空白が挟まっている。\n直近のタグは今も新しい。若い道具の年表は密で、行間を読む余地がまだ無い。それ自体がこの銘柄の現在地である。',
} as const;

/**
 * 縮刷版に綴じた過去号の手記（帰属 2026-08-01 = 第一号）。当日の手記とは別文面にする。
 * 分量は本番の契約（2段落・350〜450字）に合わせてあり、下段の組みを実寸で踏む
 */
export const E2E_FOUNDED_COLUMN = {
  date: '2026-08-01',
  content:
    '型の話ばかりが続いた週である。境界をひとつ厳しくするたび、書ける形は減り、壊れる形はもっと減る。減った分だけ書き手は迂回路を探すことになるが、その迂回路こそが後から読んで意図の分かる記述になる。\n窮屈さと安全は同じ一枚の裏表で、どちらを取るかを毎朝決めているのは書き手のほうだ。道具は選択肢を狭めるだけで、狭められた側がそれを不便と呼ぶか設計と呼ぶかまでは決めない。',
};

/**
 * 相場欄の前日比（Issue #40）を決定的に検証するための星数スナップショット。
 * `dayOffset` は紙面の号（窓終端）からの日数で、`e2eDigestDay` と同じ規則。
 *
 * global-setup とテスト実行の間に 21:00 UTC 境界を跨ぐと号が1日進むため、
 * **どちらの号でも同じ表示になる置き方**にしてある（朝刊シードと同じ配慮）:
 * - `observability-dashboard-toolkit`: +1/0/−1 を等差（+300）→ どちらでも「前日比 ▲300」
 * - `ferris-stream-processor`: 0 と −3 の2点のみ → どちらでも欠測を挟む「▼120※」
 * - `nolang`: 履歴なし → 日割へ縮退
 */
export const E2E_STAR_SNAPSHOTS = [
  { fullName: 'octocat/observability-dashboard-toolkit', dayOffset: 1, stars: 18600 },
  { fullName: 'octocat/observability-dashboard-toolkit', dayOffset: 0, stars: 18300 },
  { fullName: 'octocat/observability-dashboard-toolkit', dayOffset: -1, stars: 18000 },
  { fullName: 'octocat/ferris-stream-processor', dayOffset: 0, stars: 9000 },
  { fullName: 'octocat/ferris-stream-processor', dayOffset: -3, stars: 9120 },
] as const;

/**
 * 購読面（Issue #42）の星取帳が login 解決に使うAccount行の値。
 * global-setup がこの providerAccountId でAccount行をシードし、モックサーバーは
 * `GET /user/:id` がこのIDに一致したときだけ login を返す（他は404 = login-missing経路）。
 */
export const E2E_GITHUB_ACCOUNT = {
  providerAccountId: '99000001',
  login: 'e2e-stargazer',
} as const;

/**
 * 検索語がこのプレフィックスで始まるとき、モックは**その名前の合成銘柄を鋳造して**返す。
 * 購読→解約の往復テストが実行ごとに一意な銘柄を使い、シード11件や他テストの
 * アサーションに一切触れないための仕掛け（`slow`/`ratelimited` ownerの一意化と同じ理屈）。
 * 鋳造銘柄のownerは `minted-owner` 固定
 */
export const MINTED_REPO_PREFIX = 'minted';

/** リポジトリ詳細の404経路を踏むためのowner。モックサーバーはこのownerに対して404を返す */
export const MISSING_OWNER = 'missing';

/**
 * `MISSING_OWNER` 配下でリリース取得だけが500になるリポジトリ名。
 * 並列化後は「リポジトリが404でもリリース取得は走る」ため、その失敗を捨てて
 * 404表示になることを検証するために使う（Issue #6）。
 */
export const FAILING_RELEASES_NAME = 'releases-500';

/**
 * 並列取得（Issue #6）の検証用。このプレフィックスで始まるownerへのリクエストに対し、
 * モックサーバーは応答を遅らせたうえで開始/終了時刻を記録し、`/__requests` で返す。
 * 遅延を入れるのは、直列と並列の差を「たまたま速かった」で埋もれさせないため。
 */
export const SLOW_OWNER_PREFIX = 'slow';

/** 遅延させるミリ秒。直列なら2本目の開始が1本目の終了より後になる幅を確保する */
export const SLOW_RESPONSE_MS = 400;

/**
 * レート上限の縮退表示（Issue #23）の検証用。このプレフィックスで始まるownerへの応答は、
 * モックサーバーが `x-ratelimit-remaining` をフロア未満（0）にして返す。
 * これを踏んだアプリプロセスは以降coreプールを遮断するため、`RATE_LIMIT_APP_PORT` の
 * インスタンスに対してのみ使う。ownerの最大長は39文字（`src/lib/favorite-input.ts`）なので、
 * 一意化のサフィックスを足しても収まる短さにしておく。
 */
export const RATE_LIMITED_OWNER_PREFIX = 'ratelimited';
