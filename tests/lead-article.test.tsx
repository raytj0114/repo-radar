import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LeadArticle } from '@/components/features/paper/lead-article';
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

/** 本文の組み順を「ブロックの並び」として読む（クラス名はCSS Modulesの実装に依存させない） */
function leadBlocks(leadEntry: DigestEntry) {
  const { container } = render(<LeadArticle entry={leadEntry} />);
  const body = container.querySelector('[class*="leadBody"]');
  expect(body).not.toBeNull();
  return Array.from(body!.children);
}

afterEach(() => {
  cleanup();
});

describe('LeadArticle', () => {
  it('前文・事実2段落の後に◇で区切って解釈の一段を置き、署名で閉じる', () => {
    const blocks = leadBlocks(entry());

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '既定値が反転した。',
      'PPRが昇格した。',
      '◇',
      '注意が要る。',
      '（観測員）',
    ]);
    // 区切りの◇は飾りなので読み上げからは外す
    expect(blocks[3]).toHaveAttribute('aria-hidden', 'true');
    // 一面は囲みを使わない（囲みは出典を伴う引用の器＝銘柄面のAI要約専用）
    expect(blocks.some((block) => block.className.includes('pullquote'))).toBe(false);
  });

  it('要約の行数が契約と合わなければ◇も解釈も出さず、全行を段落に組む', () => {
    const blocks = leadBlocks(entry({ summary: '・事実A。\n・事実B。' }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '事実A。',
      '事実B。',
      '（観測員）',
    ]);
  });

  it('要約が無ければ地の文だけを組み、◇も解釈も署名も出さない', () => {
    const blocks = leadBlocks(entry({ summary: null, lede: null, noteless: true }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      'このリリースにノートは無い。着信の事実のみを報じる。',
    ]);
  });
});
