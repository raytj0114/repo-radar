import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LeadArticle, LeadHoliday, LeadInvitation } from '@/components/features/paper/lead-article';
import type { DigestEntry } from '@/lib/digest';

// 一面トップの組み順（Issue #66）。解釈は事実の後に一段だけ置く記事の着地点なので、
// ◇で区切って本文の最後の一段として組み、署名は記事末の「（観測員）」で閉じる。
// 囲み（.pullquote）は出典を伴う引用の器なので一面では使わない＝銘柄面のAI要約専用。
// E2Eのシードは契約どおりの3行要約1件しか踏めないため、縮退経路はここで固定する。

function entry(overrides: Partial<DigestEntry> = {}): DigestEntry {
  return {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
    tagName: 'v16.4.0',
    releaseName: 'v16.4.0',
    publishedAt: '2026-08-12T03:00:00Z',
    headline: 'キャッシュ既定、静かに反転',
    lede: '米Vercel社は未明、v16.4.0を公開した。',
    summary: '・既定値が反転した。\n・PPRが昇格した。\n・注意が要る。',
    hasBreaking: true,
    noteless: false,
    ...overrides,
  };
}

/**
 * 本文の組み順を段落の並びとして読む（クラス名はCSS Modulesの実装に依存させない）。
 * 結び（◇・解釈・署名）はラッパで束ねてあるため、直下の子ではなく段落を辿る
 */
function leadParagraphs(leadEntry: DigestEntry) {
  const { container } = render(<LeadArticle entry={leadEntry} />);
  const body = container.querySelector('[class*="leadBody"]');
  expect(body).not.toBeNull();
  return { body: body!, paragraphs: Array.from(body!.querySelectorAll('p')) };
}

afterEach(() => {
  cleanup();
});

describe('LeadArticle', () => {
  it('前文・事実2段落の後に◇で区切って解釈の一段を置き、署名で閉じる', () => {
    const { body, paragraphs } = leadParagraphs(entry());

    expect(paragraphs.map((p) => p.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '既定値が反転した。',
      'PPRが昇格した。',
      '◇',
      '注意が要る。',
      '（観測員）',
    ]);
    // 区切りの◇は飾りなので読み上げからは外す
    expect(paragraphs[3]).toHaveAttribute('aria-hidden', 'true');
    // 一面は囲みを使わない（囲みは出典を伴う引用の器＝銘柄面のAI要約専用）
    expect(body.querySelector('[class*="pullquote"]')).toBeNull();
  });

  it('結び（◇・解釈・署名）は一つの塊にまとめる（3段組で段に取り残させないため）', () => {
    const { body } = leadParagraphs(entry());
    const musubi = body.querySelector('[class*="musubi"]');

    expect(musubi).not.toBeNull();
    expect(Array.from(musubi!.children).map((child) => child.textContent)).toEqual([
      '◇',
      '注意が要る。',
      '（観測員）',
    ]);
  });

  it('要約の行数が契約と合わなければ◇も解釈も出さず、全行を段落に組む（署名は残る）', () => {
    const { body, paragraphs } = leadParagraphs(entry({ summary: '・事実A。\n・事実B。' }));

    expect(paragraphs.map((p) => p.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '事実A。',
      '事実B。',
      '（観測員）',
    ]);
    // 束ねる中身（解釈）が無い号にラッパだけ残さない
    expect(body.querySelector('[class*="musubi"]')).toBeNull();
  });

  it('要約が無ければ地の文だけを組み、◇も解釈も署名も出さない', () => {
    const { paragraphs } = leadParagraphs(entry({ summary: null, lede: null, noteless: true }));

    expect(paragraphs.map((p) => p.textContent)).toEqual([
      'このリリースにノートは無い。着信の事実のみを報じる。',
    ]);
  });
});

// 一面が記事にならない朝の二態（Issue #65）。観測域が「ある（信号が無いだけ）」のか
// 「無い」のかで面そのものが変わる——前者は休載、後者は御購読の御案内。
// E2Eはゼロ購読ユーザーで実物を踏むが、二態の出し分けと導線の格付けはここで固定する。

describe('LeadInvitation', () => {
  it('御購読の御案内を組み、主導線＝星取帳・副導線＝銘柄検索の順に判子を並べる', () => {
    render(<LeadInvitation />);

    expect(screen.getByRole('heading', { name: '御購読の御案内', level: 2 })).toBeInTheDocument();

    const stamps = screen.getAllByRole('link');
    expect(stamps.map((link) => link.textContent)).toEqual(['星取帳を繰る', '銘柄を検索する']);
    // 主導線は星取帳への深リンク。`?star=1` が落ちると扉が閉じたままの購読面に着く
    expect(stamps[0]).toHaveAttribute('href', '/favorites?star=1');
    expect(stamps[1]).toHaveAttribute('href', '/favorites');
  });

  it('主導線だけを朱の判子にする（格付けを色が担う）', () => {
    render(<LeadInvitation />);
    const [primary, secondary] = screen.getAllByRole('link');

    expect(primary.className).toMatch(/stampShu/);
    expect(secondary.className).not.toMatch(/stampShu/);
  });

  it('記事の到着は約束しない（登録した銘柄が静かな朝は休載になるため）', () => {
    const { container } = render(<LeadInvitation />);

    expect(container.textContent).toContain('ここが観測の紙面になる');
    expect(container.textContent).not.toContain('記事が立つ');
  });

  it('購読の入口にトレンド面を出さない（続報が来ない銘柄の相場は入口に不適格）', () => {
    render(<LeadInvitation />);

    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).not.toContain('/trending');
    }
  });
});

describe('LeadHoliday', () => {
  it('静かな朝を報じるだけで、導線は持たない（観測域は既にあるため）', () => {
    render(<LeadHoliday />);

    expect(
      screen.getByRole('heading', { name: '本日、一面に報じる新規リリースなし', level: 2 })
    ).toBeInTheDocument();
    expect(screen.getByText('静かな朝である')).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });
});
