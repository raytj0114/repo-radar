import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ColumnBox, ColumnHoliday, FoldedColumn } from '@/components/features/paper/column-box';

const PARAGRAPHS = ['一段落目である。事象から書き起こす。', '二段落目である。ここで結ぶ。'];

afterEach(() => {
  cleanup();
});

describe('ColumnBox（一面の観測手記）', () => {
  it('縦帯の欄名と段落を組み順どおりに組む', () => {
    const { container } = render(<ColumnBox paragraphs={PARAGRAPHS} />);

    expect(screen.getByRole('heading', { name: '観測手記' })).toBeInTheDocument();
    expect(
      [...container.querySelectorAll('[class*="columnBody"] p')].map((p) => p.textContent)
    ).toEqual(PARAGRAPHS);
  });

  it('本文にリンクを張らない（購読台帳の顔にしない。全ユーザー横断の素材から書かれるため）', () => {
    const { container } = render(<ColumnBox paragraphs={PARAGRAPHS} />);

    expect(container.querySelectorAll('a')).toHaveLength(0);
  });

  it('署名を出さない（実新聞のコラムと同じく手記は無署名）', () => {
    render(<ColumnBox paragraphs={PARAGRAPHS} />);

    expect(screen.queryByText('（観測員）')).not.toBeInTheDocument();
  });
});

describe('ColumnHoliday', () => {
  it('帯は畳んで看板と一行だけで休載を報じる（朱帯は手記が実在する朝だけ立つ）', () => {
    const { container } = render(<ColumnHoliday />);

    expect(screen.getByText('観測手記')).toBeInTheDocument();
    expect(screen.getByText('本日の手記は休載。')).toBeInTheDocument();
    // 縦帯（.tate）を出さないのが相場・沈黙の縮退と揃えた文法
    expect(container.querySelector('[class*="tate"]')).toBeNull();
  });
});

describe('FoldedColumn（縮刷版に畳んだ観測手記）', () => {
  it('看板と本文だけに畳み、縦帯を出さない（縮刷の作法・三色原則）', () => {
    const { container } = render(<FoldedColumn paragraphs={PARAGRAPHS} />);

    expect(screen.getByText('観測手記')).toBeInTheDocument();
    expect(container.querySelector('[class*="tate"]')).toBeNull();
    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual(PARAGRAPHS);
  });
});
