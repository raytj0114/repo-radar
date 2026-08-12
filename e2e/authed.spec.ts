import { anonTest, expect, test, watchConsoleErrors } from './fixtures';
import {
  E2E_DIGEST,
  E2E_DIGEST_ENTRIES,
  E2E_FAVORITES,
  E2E_TODAY_DIGEST_ENTRIES,
  FAILING_RELEASES_NAME,
  MISSING_OWNER,
  MOCK_GITHUB_BASE_URL,
  SLOW_OWNER_PREFIX,
} from './constants';

// 認証必須画面のスモーク（Issue #16）。
// GitHub APIは e2e/mock-github/server.mjs に差し替わっており、DBは e2e/global-setup.ts が
// 決定的にシードしている。外部への実通信が無いことは fixtures.ts のガードが各テストで検証する。

const [PRIMARY_FAVORITE] = E2E_FAVORITES;
const PRIMARY_FULL_NAME = `${PRIMARY_FAVORITE.owner}/${PRIMARY_FAVORITE.name}`;

/** モックのリリースは3件だがdraftが1件混ざるため、画面に出るのはリポジトリあたり2件 */
const VISIBLE_RELEASES_PER_REPO = 2;

test.describe('紙面（トップ）', () => {
  test('題字・一面・二番手・短信・沈黙・相場・天気・奥付が組まれる', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/');

    // 題字と日付行（号数・和文日付は純関数のユニットテスト側で担保し、ここでは構造のみ見る）
    await expect(page.getByRole('heading', { name: '日刊 RepoRadar', level: 1 })).toBeVisible();
    await expect(page.getByText('朝刊（六時締）')).toBeVisible();

    // 一面: 当日ダイジェストのシード（E2E_TODAY_DIGEST_ENTRIES）の1件目が
    // 決定則（破壊的変更優先）で選ばれ、headline・lede・【破壊的変更】が組まれる
    const lead = E2E_TODAY_DIGEST_ENTRIES[0];
    await expect(page.getByRole('link', { name: lead.headline })).toBeVisible();
    // 脇の刷り込み行のリンク規約（#58追補）: 銘柄名は銘柄面へ、リリース番号は原典（GitHubのリリース）へ
    await expect(page.getByRole('link', { name: lead.fullName, exact: true })).toHaveAttribute(
      'href',
      `/repos/${lead.owner}/${lead.repo}`
    );
    await expect(page.getByRole('link', { name: lead.tagName, exact: true })).toHaveAttribute(
      'href',
      `https://github.com/${lead.owner}/${lead.repo}/releases/tag/${encodeURIComponent(lead.tagName)}`
    );
    await expect(page.getByText(lead.lede)).toBeVisible();
    await expect(page.getByText('【破壊的変更】')).toBeVisible();
    // 一面本文: 事実2行は段落、最終行（解釈）は◇で区切って末尾の一段に組み、署名で閉じる
    // （Issue #57 は囲み引用にしたが #66 で取り下げた）。組み順ごと配列で見る
    // ——ブロックの存在確認だけでは「解釈が本文の途中へ動く」回帰を素通りさせてしまう
    const leadLines = lead.summary.split('\n').map((line) => line.replace(/^・/, ''));
    await expect(page.locator('main [class*="leadBody"] p')).toHaveText([
      lead.lede,
      leadLines[0],
      leadLines[1],
      '◇',
      leadLines[2],
      '（観測員）',
    ]);
    // 一面は囲みを使わない（囲みは出典を伴う引用の器＝銘柄面のAI要約専用。#66の裁定）
    await expect(page.locator('main [class*="pullquote"]')).toHaveCount(0);
    // ◇は次の段落を導く合図なので、3段組で段に取り残させない。結び（◇・解釈・署名）を
    // 一つの塊にして分割を禁じることで担保する。DOMの順序を見る上のアサーションでは
    // 段の分断を検出できないため、束ね方（構造）と分割禁止（CSS）の両方を見る
    const musubi = page.locator('main [class*="musubi"]');
    await expect(musubi.locator('> *')).toHaveText(['◇', leadLines[2], '（観測員）']);
    await expect(musubi).toHaveCSS('break-inside', 'avoid');
    // 実際の配置でも同じ段に載っていること（段が違えば左端のxが段幅ぶんずれる）。
    // シードの分量では段境界に当たらない号もあるため、これは効果の確認で、
    // 回帰を止めているのは上の2つ
    const kugiriBox = await page.locator('main [class*="kugiri"]').boundingBox();
    const kaishakuBox = await page.locator('main [class*="kaishaku"]').boundingBox();
    expect(kugiriBox, '◇が描画されていない').not.toBeNull();
    expect(kaishakuBox, '解釈の一段が描画されていない').not.toBeNull();
    expect(Math.abs(kugiriBox!.x - kaishakuBox!.x), '◇と解釈が別の段に載っている').toBeLessThan(1);
    expect(kugiriBox!.y, '◇が解釈より下にある').toBeLessThan(kaishakuBox!.y);
    // 二番手は別リポジトリの2件目。位置を名乗る看板は紙面に存在しない（Issue #57）が、
    // 銘柄の分野を名乗る看板は掲げる（Issue #58。シードの section = データ基盤）
    await expect(
      page.getByRole('link', { name: E2E_TODAY_DIGEST_ENTRIES[1].headline })
    ).toBeVisible();
    await expect(page.getByText('二番手')).toHaveCount(0);
    await expect(page.locator('main [class*="kanban"]', { hasText: 'データ基盤' })).toBeVisible();

    // 短信: 一面・二番手で扱った銘柄（next.js / prisma）は載らず、他の最新信号が並ぶ。
    // モックは相対日付を返すため「着信（十三日前）」相当の行が常に存在する
    await expect(page.getByText('v16.3.0-canary.1 が着信').first()).toBeVisible();
    await expect(
      page.locator('main ul > li').filter({ hasText: `▽${PRIMARY_FAVORITE.name}` })
    ).toHaveCount(0);
    // draftリリースは短信にも載らない（旧タイムアラインからの回帰防止を引き継ぐ）
    await expect(page.getByText('v17.0.0-draft')).toHaveCount(0);

    // 沈黙の記録: silent ownerだけが数年前の日付を返し、一年超の太字（dead行）になる
    const silentRow = page.getByRole('row', { name: /silent-archive\/legacy-parser/ });
    await expect(silentRow).toBeVisible();
    await expect(silentRow.locator('td').first()).toHaveCSS('font-weight', '700');

    // 相場: searchモック由来の銘柄と星数（18420 → ja-JPロケールの桁区切り）
    await expect(page.getByRole('cell', { name: 'octocat/ferris-stream-processor' })).toBeVisible();
    await expect(page.getByText('18,420')).toBeVisible();

    // 前日比（Issue #40）: 数字の出所はシードした星数スナップショットの実差分だけ。
    // 三態（前日比 / 欠測を挟む直近観測比 / 履歴なしの日割）が同じ列に並ぶ
    const marketRow = (fullName: string) => page.getByRole('row').filter({ hasText: fullName });
    await expect(marketRow('octocat/observability-dashboard-toolkit')).toContainText('▲300');
    await expect(marketRow('octocat/ferris-stream-processor')).toContainText('▼120※');
    await expect(marketRow('octocat/nolang')).toContainText('日割');
    // 読み上げ用ラベルで「前日比」と「直近観測比」の別まで固定する。可視テキストの部分一致だけだと
    // `▲300` は `▲300※` にもマッチするため、観測日の読み戻しが1日ずれても緑のまま通ってしまう
    await expect(page.getByRole('cell', { name: '前日比 300増', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: '直近観測比 120減', exact: true })).toBeVisible();

    // 天気: /rate_limit モック（4999/5000）→ 晴
    await expect(page.getByText('4,999 ／ 5,000')).toBeVisible();
    await expect(page.getByText('晴', { exact: true })).toBeVisible();

    // ラテ欄（Issue #41）: JORR の番組表と、世界観の内側に置いた /radio への導線
    await expect(page.getByText('JORR 本日の放送')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'レポレーダー第一' })).toBeVisible();
    await expect(page.getByRole('link', { name: /受信機を合わせる/ })).toHaveAttribute(
      'href',
      '/radio'
    );

    // 奥付: 紙面内ナビ（ヘッダーの代替）とログアウト
    const colophonNav = page.getByRole('navigation', { name: '紙面案内' });
    await expect(colophonNav.getByRole('link', { name: '縮刷版（ダイジェスト）' })).toBeVisible();
    // 購読面への導線（Issue #42）
    await expect(colophonNav.getByRole('link', { name: '購読面' })).toHaveAttribute(
      'href',
      '/favorites'
    );
    // 深夜放送の導線は奥付からラテ欄へ移した（Issue #41）
    await expect(colophonNav.getByRole('link', { name: '深夜放送' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '退勤（ログアウト）' })).toBeVisible();

    assertNoConsoleErrors();
  });

  // ストリーミングは「初回レスポンスのHTMLに何がどの順で入っているか」で検証する。
  // 描画タイミングを見る方式はモックが速いとすり抜けるため、バイト列の順序で確定的に判定する。
  // スケルトンの目印は aria-label にする（aria-busy は他のフォールバックにもあり区別できない）
  test('シェル（題字）は本文の取得を待たずに先に送出される', async ({ page }) => {
    const html = await (await page.request.get('/')).text();

    const shellIndex = html.indexOf('<h1');
    const skeletonIndex = html.indexOf('組版中');
    const bodyIndex = html.indexOf(E2E_TODAY_DIGEST_ENTRIES[0].headline);

    expect(shellIndex, 'シェル（題字）が初回HTMLに含まれていない').toBeGreaterThanOrEqual(0);
    // 題字（シェル）→ スケルトン（Suspenseフォールバック）→ 後追いの紙面本文、の順に届く
    expect(skeletonIndex, 'Suspenseフォールバックが初回HTMLに含まれていない').toBeGreaterThan(
      shellIndex
    );
    expect(bodyIndex, '紙面本文がシェルより先に届いている').toBeGreaterThan(skeletonIndex);
  });
});

test.describe('トレンド面', () => {
  test('相場の全表が組まれ、前日比が一面の相場欄と同じ帯で出る', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/trending');

    await expect(page.getByRole('heading', { name: 'トレンド面', level: 1 })).toBeVisible();
    await expect(page.locator('main tbody > tr')).toHaveCount(3);
    // 18420 → ja-JPロケールの桁区切り。モックの数値がサーバー側fetch経由で描画されている証拠になる
    await expect(page.getByText('18,420')).toBeVisible();

    // 前日比（Issue #40/#41）: 数字の出所は一面の相場欄と同じ星数スナップショットの実差分だけ。
    // 三態（前日比 / 欠測を挟む直近観測比 / 履歴なしの日割）が同じ列に並ぶ
    const row = (fullName: string) => page.getByRole('row').filter({ hasText: fullName });
    await expect(row('octocat/observability-dashboard-toolkit')).toContainText('▲300');
    await expect(row('octocat/ferris-stream-processor')).toContainText('▼120※');
    await expect(row('octocat/nolang')).toContainText('日割');
    await expect(page.getByRole('cell', { name: '前日比 300増', exact: true })).toBeVisible();

    assertNoConsoleErrors();
  });

  test('言語別の判子で絞り込める', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/trending');

    await page
      .getByRole('navigation', { name: '言語別' })
      .getByRole('link', { name: 'Rust' })
      .click();

    await expect(page).toHaveURL(/\/trending\?language=Rust$/);
    await expect(page.locator('main tbody > tr')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'octocat/ferris-stream-processor' })).toBeVisible();

    // 活性判子（墨地）の文字は紙色。`.paper a { color: inherit }` に負けると
    // 墨地に墨文字＝不可視になる（プレビュー実機で発見した回帰のガード）
    const activeStamp = page
      .getByRole('navigation', { name: '言語別' })
      .getByRole('link', { name: 'Rust' });
    await expect(activeStamp).toHaveAttribute('aria-current', 'page');
    await expect(activeStamp).toHaveCSS('color', 'rgb(246, 240, 227)');
    await expect(activeStamp).toHaveCSS('background-color', 'rgb(33, 28, 20)');

    assertNoConsoleErrors();
  });
});

test.describe('縮刷版', () => {
  test('朝刊（entries形式）の号が総括とリンク付きの記事で組まれる', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/digest');

    await expect(page.getByRole('heading', { name: '縮刷版', level: 1 })).toBeVisible();
    // 号の日付は**発行朝**（帰属日+1のJST朝6時）。帰属日の直刷り（1日ずれ）への回帰ガード:
    // E2E_DIGEST_ENTRIES は帰属 2026-07-02 なので、紙面には七月三日と刷られる
    await expect(page.getByText('二〇二六年七月三日')).toBeVisible();
    await expect(page.getByText('二〇二六年七月二日')).toHaveCount(1); // 旧形式（帰属7/1）の発行朝のみ
    // 冒頭の総括はルールベース生成（シードの3エントリと対応）
    await expect(page.getByText('3リポジトリ・3リリース（うち破壊的変更1件）')).toBeVisible();
    // 記事の並びに columnBody の地の文字下げ（1em）が漏れない（1行目だけ右にずれる乱れの回帰ガード）
    await expect(page.getByText('3リポジトリ・3リリース（うち破壊的変更1件）')).toHaveCSS(
      'text-indent',
      '0px'
    );
    // AIの見出しと破壊的変更の標（一面と同じ【破壊的変更】表記）。
    // 当日の朝刊シード（E2E_TODAY_DIGEST_ENTRIES）にも破壊的変更・同一リポジトリの
    // リンクが含まれるため、first()で厳密モード違反を避ける
    await expect(page.getByText(E2E_DIGEST_ENTRIES.entries[0].headline ?? '')).toBeVisible();
    await expect(page.getByText('【破壊的変更】').first()).toBeVisible();
    // 記事はリポジトリ詳細へのリンク
    await expect(page.getByRole('link', { name: /vercel\/next\.js/ }).first()).toHaveAttribute(
      'href',
      '/repos/vercel/next.js'
    );
    // 本文なし（noteless）と要約の生成失敗はラベルを分ける（Issue #36 指摘2）
    await expect(page.getByText('リリースノートなし')).toBeVisible();
    await expect(page.getByText('要約を生成できませんでした')).toBeVisible();

    assertNoConsoleErrors();
  });

  test('直近三号より古い号は綴じられ、開くと旧形式（contentのみ）も表示される', async ({
    page,
  }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/digest');

    // シードは4号（翌日窓・当日窓・7/2・7/1）。4号目の旧形式（帰属7/1=発行朝7/2）は
    // 目次の一行に畳まれており、本文はまだ見えない
    await expect(page.getByText(E2E_DIGEST.content)).toBeHidden();
    await page.locator('summary').filter({ hasText: '二〇二六年七月二日' }).click();
    await expect(page.getByText(E2E_DIGEST.content)).toBeVisible();

    // 当日分の朝刊をシードしている（紙面の一面検証用）ため、組版中の帯は出ない。
    // 帯側の分岐（hasToday）はユニットテスト相当の判定式が単純なため、ここでは不在のみ見る
    await expect(page.getByText('本日の朝刊は組版中')).toBeHidden();

    assertNoConsoleErrors();
  });
});

test.describe('銘柄面', () => {
  test('リポジトリ情報とリリース履歴が表示される', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto(`/repos/${PRIMARY_FAVORITE.owner}/${PRIMARY_FAVORITE.name}`);

    // h1は面の題字（銘柄面）。銘柄名は欄の見出し（h2）になる（Issue #41）
    await expect(page.getByRole('heading', { name: '銘柄面', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: PRIMARY_FULL_NAME, level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'リリース履歴', level: 2 })).toBeVisible();
    await expect(page.locator('main ol > li')).toHaveCount(VISIBLE_RELEASES_PER_REPO);
    await expect(page.getByRole('link', { name: 'v16.2.0', exact: true })).toBeVisible();
    // AI要約はボタン押下でのみ発火する。ここでは押さない＝Geminiへの通信は起きない
    await expect(page.getByRole('button', { name: 'AI要約を表示' })).toBeVisible();

    assertNoConsoleErrors();
  });

  test('存在しないリポジトリでは見つからない旨を表示する', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto(`/repos/${MISSING_OWNER}/unknown-repo`);

    await expect(page.getByText('該当銘柄は見当たらない')).toBeVisible();

    assertNoConsoleErrors();
  });

  // 並列化（Issue #6）の回帰防止。直列に戻すと2本目の取得が1本目の応答後に始まるため落ちる。
  // モックサーバー側で応答を SLOW_RESPONSE_MS 遅らせ、リクエストの開始・終了時刻で判定する
  // （画面の表示時間で測る方式はマシンの速度に左右されるため使わない）。
  // Nextのfetchキャッシュに当たると2回目以降リクエストが発生しないので、ownerは実行ごとに変える
  test('リポジトリメタとリリースを同時に取得する', async ({ page, request }, testInfo) => {
    const owner = `${SLOW_OWNER_PREFIX}-${testInfo.project.name}-${Date.now()}`;
    const name = 'parallel-fetch';

    await page.goto(`/repos/${owner}/${name}`);
    await expect(page.getByRole('heading', { name: `${owner}/${name}`, level: 2 })).toBeVisible();

    const log: { path: string; startedAt: number; endedAt: number | null }[] = await (
      await request.get(`${MOCK_GITHUB_BASE_URL}/__requests?owner=${owner}`)
    ).json();
    const repository = log.find((entry) => entry.path === `/repos/${owner}/${name}`);
    const releases = log.find((entry) => entry.path === `/repos/${owner}/${name}/releases`);

    expect(repository, 'リポジトリメタのリクエストが記録されていない').toBeDefined();
    expect(releases, 'リリースのリクエストが記録されていない').toBeDefined();
    // 画面が描画済み＝両方の応答をアプリが受け取った後なので endedAt は必ず埋まっている。
    // 埋まっていないなら記録側の不具合であり、比較の前に切り分けられるようにする
    expect(repository?.endedAt, 'リポジトリメタの応答完了が記録されていない').toEqual(
      expect.any(Number)
    );
    expect(
      releases?.startedAt,
      'リリースの取得がリポジトリメタの応答完了後に始まっている（直列になっている）'
    ).toBeLessThan(repository?.endedAt ?? 0);
  });

  // 並列化により、リポジトリが404でもリリース取得は走ってしまう。その結果（ここでは500）を
  // 捨てられず伝播させると、404表示ではなくエラー画面になる
  test('リポジトリが404ならリリース取得の失敗は捨てて見つからない旨を表示する', async ({
    page,
  }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto(`/repos/${MISSING_OWNER}/${FAILING_RELEASES_NAME}`);

    await expect(page.getByText('該当銘柄は見当たらない')).toBeVisible();

    assertNoConsoleErrors();
  });
});

anonTest.describe('未認証', () => {
  for (const path of [
    '/',
    '/radio',
    '/favorites',
    '/trending',
    '/digest',
    `/repos/${PRIMARY_FAVORITE.owner}/${PRIMARY_FAVORITE.name}`,
  ]) {
    anonTest(`${path} は /login へリダイレクトされる`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('button', { name: 'GitHubでログイン' })).toBeVisible();
    });
  }
});
