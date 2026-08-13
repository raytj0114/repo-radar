import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { DigestEntryList } from '@/components/features/digest/digest-entry-list';
import type { DigestEntry } from '@/lib/digest';

// 縮刷版の目次（Issue #67）: 各エントリは2行まで。1行目 = headline（銘柄面への太字リンク）+
// 破札「破」、2行目 = fullName　tagName の細字。要約全文・エントリ日付・releaseName・
// noteless/生成失敗の注記は載せない（再読は銘柄面のAI要約＝永久キャッシュが担う）。
// headline の無い旧世代はタグ名を見出しに立て、2行目のタグ名重複を避ける。

function entry(overrides: Partial<DigestEntry> = {}): DigestEntry {
  return {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
    tagName: 'v16.1.0',
    releaseName: 'Next.js 16.1',
    publishedAt: '2026-07-02T03:00:00Z',
    headline: 'Turbopackがビルド既定に',
    summary: '・Turbopackが既定のビルドになった\n・キャッシュ制御を刷新',
    hasBreaking: true,
    noteless: false,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('DigestEntryList', () => {
  it('headlineが銘柄面への太字リンクになり、細字行に fullName とタグ名が並ぶ', () => {
    render(<DigestEntryList entries={[entry()]} />);

    const link = screen.getByRole('link', { name: 'Turbopackがビルド既定に' });
    expect(link).toHaveAttribute('href', '/repos/vercel/next.js');
    const lines = Array.from(link.closest('li')!.querySelectorAll('p'));
    expect(lines).toHaveLength(2);
    expect(lines[1].textContent).toBe('vercel/next.js　v16.1.0');
  });

  it('破札「破」は hasBreaking === true のときだけ出る（false・null=未判定は出さない）', () => {
    render(
      <DigestEntryList
        entries={[
          entry(),
          entry({ repo: 'turbo', fullName: 'vercel/turbo', hasBreaking: false }),
          entry({ repo: 'swr', fullName: 'vercel/swr', hasBreaking: null }),
        ]}
      />
    );

    expect(screen.getAllByText('破')).toHaveLength(1);
  });

  it('headlineの無い旧世代はタグ名を見出しに立て、細字行はfullNameのみ（タグ名を重複させない）', () => {
    render(<DigestEntryList entries={[entry({ headline: null })]} />);

    const link = screen.getByRole('link', { name: 'v16.1.0' });
    expect(link).toHaveAttribute('href', '/repos/vercel/next.js');
    const lines = Array.from(link.closest('li')!.querySelectorAll('p'));
    expect(lines[1].textContent).toBe('vercel/next.js');
  });

  it('要約全文・エントリ日付・releaseName・注記は目次に載せない', () => {
    render(
      <DigestEntryList
        entries={[
          entry(),
          entry({ repo: 'turbo', fullName: 'vercel/turbo', summary: null, noteless: true }),
          entry({ repo: 'swr', fullName: 'vercel/swr', summary: null, noteless: false }),
        ]}
      />
    );

    expect(screen.queryByText(/Turbopackが既定のビルドになった/)).toBeNull();
    expect(screen.queryByText('Next.js 16.1')).toBeNull();
    expect(screen.queryByText(/2026\//)).toBeNull();
    expect(screen.queryByText('リリースノートなし')).toBeNull();
    expect(screen.queryByText('要約を生成できませんでした')).toBeNull();
    expect(screen.queryByText('【破壊的変更】')).toBeNull();
  });
});
