import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  composeColumnMaterial,
  ensureDailyColumn,
  scopeToWindow,
  type ColumnRepoRef,
  type ColumnSummaryRef,
} from '@/lib/daily-column';
import { COLUMN_MATERIAL_LIMIT } from '@/lib/gemini/column';
import { digestWindowFor } from '@/lib/digest-window';
import type { Release } from '@/lib/github/schemas';

const { columnFindUniqueMock, columnFindManyMock, columnUpsertMock, generateStructuredMock } =
  vi.hoisted(() => ({
    columnFindUniqueMock: vi.fn(),
    columnFindManyMock: vi.fn(),
    columnUpsertMock: vi.fn(),
    generateStructuredMock: vi.fn(),
  }));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    dailyColumn: {
      findUnique: columnFindUniqueMock,
      findMany: columnFindManyMock,
      upsert: columnUpsertMock,
    },
  },
}));

vi.mock('@/lib/gemini/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gemini/client')>()),
  generateStructured: generateStructuredMock,
}));

function release(overrides: Partial<Release>): Release {
  return {
    id: 1,
    tag_name: 'v1.0.0',
    name: 'v1.0.0',
    body: 'notes',
    draft: false,
    prerelease: false,
    html_url: 'https://github.com/a/b/releases/tag/v1.0.0',
    published_at: '2026-07-25T10:00:00Z',
    ...overrides,
  };
}

function summary(overrides: Partial<ColumnSummaryRef> = {}): ColumnSummaryRef {
  return {
    summary: '・要点その一。\n・要点その二。\n・解釈である。',
    headline: '見出し、体言止め',
    hasBreaking: false,
    section: 'フレームワーク',
    ...overrides,
  };
}

const REPO: ColumnRepoRef = { owner: 'vercel', repo: 'next.js', fullName: 'vercel/next.js' };

describe('composeColumnMaterial', () => {
  it('要約のある窓内リリースを素材にする（要点は「・」を落として渡す）', () => {
    const material = composeColumnMaterial({
      repos: [REPO],
      releasesInThisWindow: new Map([['vercel/next.js', [release({})]]]),
      summariesByKey: new Map([['vercel/next.js@v1.0.0', summary()]]),
    });

    expect(material.omittedCount).toBe(0);
    expect(material.entries).toEqual([
      {
        fullName: 'vercel/next.js',
        tagName: 'v1.0.0',
        headline: '見出し、体言止め',
        lines: ['要点その一。', '要点その二。', '解釈である。'],
        hasBreaking: false,
        section: 'フレームワーク',
      },
    ]);
  });

  it('見出しの無い要約（旧世代・縮退保存）は素材から外す', () => {
    const material = composeColumnMaterial({
      repos: [REPO],
      releasesInThisWindow: new Map([['vercel/next.js', [release({})]]]),
      summariesByKey: new Map([['vercel/next.js@v1.0.0', summary({ headline: null })]]),
    });

    expect(material.entries).toEqual([]);
  });

  it('要約がまだ無いリリースも素材から外す（手記の素材は共有要約プールのみ）', () => {
    const material = composeColumnMaterial({
      repos: [REPO],
      releasesInThisWindow: new Map([['vercel/next.js', [release({})]]]),
      summariesByKey: new Map(),
    });

    expect(material.entries).toEqual([]);
  });

  it('破壊的変更→新しい順→銘柄名の順に並べる（一面の「最大」の決定則と揃える）', () => {
    const repos: ColumnRepoRef[] = [
      { owner: 'a', repo: 'old', fullName: 'a/old' },
      { owner: 'b', repo: 'breaking', fullName: 'b/breaking' },
      { owner: 'c', repo: 'new', fullName: 'c/new' },
    ];
    const material = composeColumnMaterial({
      repos,
      releasesInThisWindow: new Map([
        ['a/old', [release({ tag_name: 'v1', published_at: '2026-07-25T01:00:00Z' })]],
        ['b/breaking', [release({ tag_name: 'v2', published_at: '2026-07-25T02:00:00Z' })]],
        ['c/new', [release({ tag_name: 'v3', published_at: '2026-07-25T09:00:00Z' })]],
      ]),
      summariesByKey: new Map([
        ['a/old@v1', summary()],
        ['b/breaking@v2', summary({ hasBreaking: true })],
        ['c/new@v3', summary()],
      ]),
    });

    expect(material.entries.map((entry) => entry.fullName)).toEqual([
      'b/breaking', // 破壊的変更が先頭
      'c/new', // 次は新しい順
      'a/old',
    ]);
  });

  it('件数上限を超えた分は落とし、落とした本数を数える（プロンプト入力を有界にする）', () => {
    const count = COLUMN_MATERIAL_LIMIT + 3;
    const repos: ColumnRepoRef[] = Array.from({ length: count }, (_unused, index) => ({
      owner: 'o',
      repo: `r${index}`,
      fullName: `o/r${index}`,
    }));
    const material = composeColumnMaterial({
      repos,
      releasesInThisWindow: new Map(repos.map((repo) => [repo.fullName, [release({})]])),
      summariesByKey: new Map(repos.map((repo) => [`${repo.fullName}@v1.0.0`, summary()])),
    });

    expect(material.entries).toHaveLength(COLUMN_MATERIAL_LIMIT);
    expect(material.omittedCount).toBe(3);
  });

  it('リポジトリの引き当ては大文字小文字を無視する（キーはcacheKeyと同じ正規化）', () => {
    const material = composeColumnMaterial({
      repos: [{ owner: 'Vercel', repo: 'Next.js', fullName: 'Vercel/Next.js' }],
      releasesInThisWindow: new Map([['vercel/next.js', [release({})]]]),
      summariesByKey: new Map([['vercel/next.js@v1.0.0', summary()]]),
    });

    expect(material.entries).toHaveLength(1);
  });
});

describe('scopeToWindow', () => {
  it('窓の外のリリースを落とす（朝刊の組み立てと同じ1式を共有する）', () => {
    const window = digestWindowFor(new Date('2026-07-25T21:00:30Z'));
    const scoped = scopeToWindow(
      new Map([
        [
          'a/b',
          [
            release({ id: 1, published_at: '2026-07-25T10:00:00Z' }), // 当日窓
            release({ id: 2, published_at: '2026-07-24T10:00:00Z' }), // 前日窓
          ],
        ],
      ]),
      window
    );

    expect(scoped.get('a/b')?.map((item) => item.id)).toEqual([1]);
  });
});

describe('ensureDailyColumn', () => {
  const material = {
    entries: [
      {
        fullName: 'vercel/next.js',
        tagName: 'v1.0.0',
        headline: '見出し、体言止め',
        lines: ['要点である。'],
        hasBreaking: false,
        section: null,
      },
    ],
    omittedCount: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    columnFindUniqueMock.mockResolvedValue(null);
    columnFindManyMock.mockResolvedValue([]);
    columnUpsertMock.mockImplementation(({ create }: { create: Record<string, unknown> }) =>
      Promise.resolve({ id: 'dc_1', createdAt: new Date(), ...create })
    );
    generateStructuredMock.mockResolvedValue({
      data: { paragraphs: ['一段落目である。', '二段落目である。'] },
      text: '',
      model: 'gemini-3.6-flash',
    });
  });

  it('素材ゼロなら生成もキャッシュ照会後の書き込みもしない（休載）', async () => {
    const result = await ensureDailyColumn({
      day: '2026-07-25',
      material: { entries: [], omittedCount: 0 },
    });

    expect(result).toEqual({ status: 'holiday' });
    expect(generateStructuredMock).not.toHaveBeenCalled();
    expect(columnUpsertMock).not.toHaveBeenCalled();
  });

  it('近日の手記の書き出しを文脈として渡す（キャッシュ読み取りのみでAI呼び出しは増えない）', async () => {
    columnFindManyMock.mockResolvedValue([
      { content: '昨日の書き出しである。続きの文もある。\n二段落目。' },
    ]);

    await ensureDailyColumn({ day: '2026-07-25', material });

    expect(generateStructuredMock).toHaveBeenCalledTimes(1);
    const prompt = generateStructuredMock.mock.calls[0][0] as string;
    // 1文目だけを渡す（切り口の反復回避が目的で、事実の出典にはしない）
    expect(prompt).toContain('昨日の書き出しである。');
    expect(prompt).not.toContain('続きの文もある。');
  });

  it('近日の手記が無ければ参考ブロックごと出さない', async () => {
    await ensureDailyColumn({ day: '2026-07-25', material });

    const prompt = generateStructuredMock.mock.calls[0][0] as string;
    expect(prompt).not.toContain('近日の観測手記の書き出し');
  });

  it('プロンプトには素材の見出しと銘柄が並ぶ', async () => {
    await ensureDailyColumn({ day: '2026-07-25', material });

    const prompt = generateStructuredMock.mock.calls[0][0] as string;
    expect(prompt).toContain('vercel/next.js v1.0.0');
    expect(prompt).toContain('見出し、体言止め');
    expect(prompt).toContain('2026-07-25');
  });
});
