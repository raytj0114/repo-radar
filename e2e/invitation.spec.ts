import type { Locator, Page } from '@playwright/test';
import { emptyUserTest, expect, expectNoHorizontalOverflow, watchConsoleErrors } from './fixtures';

// 御購読の御案内（Issue #65）: 観測域が空の読者が最初に見る面。
// 検証は購読ゼロの第二ユーザー（E2E_EMPTY_USER）で行う——シードの11銘柄を解約して
// この状態を作ると、紙面・銘柄面の他specのアンカーが崩れるため。
//
// この面が守るべき性質は文言ではなく**行き先と格付け**に現れる:
// - 購読の入口は星取帳（`/favorites?star=1`）一本。トレンド面は購読導線に使わない
//   （直近30日に作成された銘柄の相場なので、購読しても続報がほぼ来ない）
// - 主導線が朱、副導線が墨。色が付かないと二つの判子は同格に見える

/** 一面の御案内の記事。題字の耳・奥付のナビと混ざらないよう、記事の中だけを見る */
function invitationArticle(page: Page): Locator {
  return page
    .locator('main article')
    .filter({ has: page.getByRole('heading', { name: '御購読の御案内' }) });
}

/** 要素の実効文字色と、同じ要素が持つ朱（--shu）を同じ表現に揃えて返す */
async function inkOf(locator: Locator): Promise<{ color: string; shu: string }> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    // 変数の値は '#a63a2e' のまま返るため、一度描かせて color と同じ rgb() 表記にする
    const probe = document.createElement('span');
    probe.style.color = style.getPropertyValue('--shu').trim();
    document.body.append(probe);
    const shu = getComputedStyle(probe).color;
    probe.remove();
    return { color: style.color, shu };
  });
}

emptyUserTest.describe('購読ゼロの一面', () => {
  emptyUserTest('一面が御購読の御案内になり、星取帳と銘柄検索へ結ぶ', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/');

    const annai = invitationArticle(page);
    await expect(annai.getByRole('heading', { name: '御購読の御案内', level: 2 })).toBeVisible();
    await expect(annai.getByText('観測域の指定を待つ')).toBeVisible();

    // 主導線＝星取帳への深リンク。`?star=1` が落ちると扉が閉じたままの購読面に着く
    const primary = annai.getByRole('link', { name: '星取帳を繰る' });
    const secondary = annai.getByRole('link', { name: '銘柄を検索する' });
    await expect(primary).toHaveAttribute('href', '/favorites?star=1');
    await expect(secondary).toHaveAttribute('href', '/favorites');

    // 記事の到着は約束しない（登録した銘柄が静かな朝は休載になる）
    await expect(annai.getByText('ここが観測の紙面になる')).toBeVisible();

    // 観測手記は出さない（Issue #59）。手記は全ユーザー横断の素材から書かれるので、
    // 「観測域がありません」と告げる面の下に他人の観測域の随筆を刷るのは自己矛盾になる。
    // 休載の告知すら出さない（この読者には、まだ休むべき欄が無い）
    await expect(page.getByText('観測手記')).toHaveCount(0);
    await expect(page.getByText('本日の手記は休載。')).toHaveCount(0);

    // 連載「依存の系譜」も出さない（Issue #60）。理由は手記と同じ——連載は全ユーザー横断の
    // お気に入りから書かれるため、観測域の無い読者の一面に他人の銘柄の来歴を刷らない
    // （ラテ欄の番組名「依存の系譜（来歴の朗読）」は残るので、欄の見出しで数える）
    await expect(page.getByRole('heading', { name: /依存の系譜/ })).toHaveCount(0);
    await expect(page.locator('main [class*="serialBody"]')).toHaveCount(0);

    assertNoConsoleErrors();
  });

  emptyUserTest('主導線だけが朱で刷られる（格付けは色が担う）', async ({ page }) => {
    await page.goto('/');

    const annai = invitationArticle(page);
    // `.paper a { color: inherit }` に朱が負けると主・副が同じ墨になり、格付けが消える
    const primary = await inkOf(annai.getByRole('link', { name: '星取帳を繰る' }));
    const secondary = await inkOf(annai.getByRole('link', { name: '銘柄を検索する' }));

    expect(primary.color, '主導線が朱で刷られていない').toBe(primary.shu);
    expect(secondary.color, '副導線まで朱になっている').not.toBe(secondary.shu);
  });

  emptyUserTest('購読の導線はトレンド面を指さない', async ({ page }) => {
    await page.goto('/');

    // 本文はSuspenseの内側なので、記事が届くのを待ってから数える
    // （`evaluateAll` は expect と違って自動で待ち直さない）
    const annai = invitationArticle(page);
    await expect(annai.getByRole('link', { name: '星取帳を繰る' })).toBeVisible();

    const hrefs = await annai
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((href) => href?.includes('/trending'))).toEqual([]);

    // 短信欄の空状態も購読面へ送る（購読導線は面をまたいで購読面に統一されている）
    const tanshinEmpty = page.locator('p').filter({ hasText: '観測銘柄が未登録。' });
    await expect(tanshinEmpty.getByRole('link', { name: '購読面' })).toHaveAttribute(
      'href',
      '/favorites'
    );
  });

  emptyUserTest('主導線を押すと購読面の星取帳に着き、台帳は空で迎える', async ({ page }) => {
    const assertNoConsoleErrors = watchConsoleErrors(page);
    await page.goto('/');

    await invitationArticle(page).getByRole('link', { name: '星取帳を繰る' }).click();

    await expect(page).toHaveURL(/\/favorites\?star=1$/);
    await expect(page.getByRole('heading', { name: '購読面', level: 1 })).toBeVisible();
    await expect(page.getByText('星取帳', { exact: true })).toBeVisible();
    // 購読台帳の空状態（シード済みユーザーでは踏めない経路）
    await expect(page.getByText('購読銘柄なし。')).toBeVisible();

    assertNoConsoleErrors();
  });

  emptyUserTest('縮刷版の空状態も星取帳へ送る（トレンド面ではない）', async ({ page }) => {
    await page.goto('/digest');

    await expect(page.getByText('縮刷版に綴じる号はまだ無い。')).toBeVisible();
    await expect(page.getByRole('link', { name: '星取帳から観測域をつくる' })).toHaveAttribute(
      'href',
      '/favorites?star=1'
    );
    await expect(page.getByRole('link', { name: 'トレンド面で銘柄を探す' })).toHaveCount(0);
  });

  // 不変条件7: 375pxで横スクロールを出さない。判子2枚を横に並べる帯が主な危険箇所
  for (const path of ['/', '/digest']) {
    emptyUserTest(`${path}（購読ゼロ）で横スクロールが発生しない`, async ({ page }) => {
      await page.goto(path);
      await expectNoHorizontalOverflow(page);
    });
  }
});
