import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LeadArticle } from '@/components/features/paper/lead-article';
import type { DigestEntry } from '@/lib/digest';

// 一面トップの組み順（Issue #66）。解釈は事実の後に一段だけ置くので、囲みは本文の末尾に立ち、
// 署名はその囲みがダーシで背負う（記事末の「（観測員）」は二重署名になるため廃した）。
// E2Eのシードは契約どおりの3行要約1件しか踏めないため、契約が崩れた要約・要約なしの
// 縮退経路はここで固定する。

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
  it('前文・事実2段落の後に囲みを置き、署名は囲みの中にダーシで刷る', () => {
    const blocks = leadBlocks(entry());

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '既定値が反転した。',
      'PPRが昇格した。',
      '注意が要る——観測員',
    ]);
    // 解釈行だけが囲みで、事実段落は地の文のまま
    expect(blocks[3].className).toContain('pullquote');
    expect(blocks[1].className).not.toContain('pullquote');
    // 記事末の「（観測員）」は廃止（署名は紙面に一つだけ）
    expect(blocks.some((block) => block.textContent === '（観測員）')).toBe(false);
  });

  it('解釈行は語中で折れないよう、文節の境目に <wbr> を差して組む', () => {
    const blocks = leadBlocks(
      entry({ summary: '・事実A。\n・事実B。\n・現場では二重化に注意が要る。' })
    );
    const quote = blocks[3];

    // 表示される文字列は変わらない（<wbr> は文字を持たない）
    expect(quote.textContent).toBe('現場では二重化に注意が要る——観測員');
    // 「現／場」のような語中割れを防ぐ位置に折り返し候補が入っている
    expect(quote.querySelectorAll('wbr').length).toBeGreaterThan(0);
    expect(quote.innerHTML).toContain('現場では<wbr>');
  });

  it('要約の行数が契約と合わなければ囲みは組まず、署名も出さない', () => {
    const blocks = leadBlocks(entry({ summary: '・事実A。\n・事実B。' }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      '米Vercel社は未明、v16.4.0を公開した。',
      '事実A。',
      '事実B。',
    ]);
    expect(blocks.some((block) => block.className.includes('pullquote'))).toBe(false);
    expect(blocks.some((block) => block.textContent?.includes('観測員'))).toBe(false);
  });

  it('要約が無ければ地の文だけを組み、囲みも署名も出さない', () => {
    const blocks = leadBlocks(entry({ summary: null, lede: null, noteless: true }));

    expect(blocks.map((block) => block.textContent)).toEqual([
      'このリリースにノートは無い。着信の事実のみを報じる。',
    ]);
  });
});
