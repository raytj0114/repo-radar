import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { SerialBox } from '@/components/features/paper/serial-box';

const PARAGRAPHS = [
  '一段落目である。誕生の頃を書く。',
  '二段落目である。節目を書く。',
  '三段落目である。現在地で結ぶ。',
];

afterEach(() => {
  cleanup();
});

describe('SerialBox（連載「依存の系譜」・Issue #60）', () => {
  it('看板・回数（位取りの漢数字）・題・段落を組み順どおりに組む', () => {
    const { container } = render(
      <SerialBox
        installmentNumber={131}
        title="express——十年の静止、その後"
        paragraphs={PARAGRAPHS}
      />
    );

    expect(screen.getByText('連載')).toBeInTheDocument();
    // 回数は「第百三十一回」（位取り）。号数の字読み（第一三一号）とは別の型
    expect(screen.getByRole('heading', { name: /依存の系譜　第百三十一回/ })).toBeInTheDocument();
    expect(screen.getByText('express——十年の静止、その後')).toBeInTheDocument();
    expect(
      [...container.querySelectorAll('[class*="serialBody"] p')].map((p) => p.textContent)
    ).toEqual(PARAGRAPHS);
  });

  it('本文にリンクを張らない（手記と同じ「ガラス越し」の格付け。全ユーザー横断の素材のため）', () => {
    const { container } = render(
      <SerialBox installmentNumber={1} title="題である" paragraphs={PARAGRAPHS} />
    );

    expect(container.querySelectorAll('a')).toHaveLength(0);
  });

  it('次回予告を出さない（初版見送りの編集裁定。輪番は購読の増減で外れうる）', () => {
    render(<SerialBox installmentNumber={1} title="題である" paragraphs={PARAGRAPHS} />);

    expect(screen.queryByText(/次回/)).not.toBeInTheDocument();
  });
});
