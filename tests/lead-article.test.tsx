import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LeadArticle } from '@/components/features/paper/lead-article';
import type { DigestEntry } from '@/lib/digest';

// 一面トップの組み順（Issue #66）。囲み引用は本文の一節の抜き出しなので、署名の隣ではなく
// 事実段落の間に入る。E2Eのシードは契約どおりの3行要約1件しか踏めないため、
// 契約が崩れた要約・要約なしの縮退経路はここで固定する。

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
  it('前文・事実1・囲み・事実2・署名の順に組み、囲みを署名の隣に置かない', () => {
    const blocks = leadBlocks(entry());

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '既定値が反転した。',
      '注意が要る',
      'PPRが昇格した。',
      '（観測員）',
    ]);
    // 解釈行だけが囲みで、事実段落は地の文のまま
    expect(blocks[2].className).toContain('pullquote');
    expect(blocks[1].className).not.toContain('pullquote');
    expect(blocks[3].className).not.toContain('pullquote');
  });

  it('要約の行数が契約と合わなければ囲みは組まず、全行を段落にして署名で閉じる', () => {
    const blocks = leadBlocks(entry({ summary: '・事実A。\n・事実B。' }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '事実A。',
      '事実B。',
      '（観測員）',
    ]);
    expect(blocks.some((block) => block.className.includes('pullquote'))).toBe(false);
  });

  it('要約が無ければ地の文だけを組み、囲みも署名も出さない', () => {
    const blocks = leadBlocks(entry({ summary: null, lede: null, noteless: true }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      'このリリースにノートは無い。着信の事実のみを報じる。',
    ]);
  });
});
