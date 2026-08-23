import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runDailyDigest } from '@/lib/digest';
import type { Release, Repository } from '@/lib/github/schemas';

// 観測手記フェーズ（Issue #59）が cron の中でどう振る舞うかを見る。
// digest.test.ts と同じモック構成だが、ここは手記の会計と隔離だけを主題にする。
//
// ⚠️ prisma モックの dailyColumn を落とさないこと: 手記フェーズは隔離の try/catch に包まれているため、
// モックが無いと `undefined.findUnique` が握りつぶされ、フェーズが丸ごと死んだまま全部が緑になる。

const {
  columnFindUniqueMock,
  columnFindManyMock,
  columnUpsertMock,
  digestFindManyMock,
  digestUpsertMock,
  favoritesFindManyMock,
  fetchReleasesMock,
  fetchRepositoryMock,
  searchTrendingRepositoriesMock,
  snapshotCreateManyMock,
  summaryFindUniqueMock,
  summaryFindManyMock,
  summaryUpsertMock,
  generateStructuredMock,
  historyCountMock,
} = vi.hoisted(() => ({
  columnFindUniqueMock: vi.fn(),
  columnFindManyMock: vi.fn(),
  columnUpsertMock: vi.fn(),
  digestFindManyMock: vi.fn(),
  digestUpsertMock: vi.fn(),
  favoritesFindManyMock: vi.fn(),
  fetchReleasesMock: vi.fn(),
  fetchRepositoryMock: vi.fn(),
  searchTrendingRepositoriesMock: vi.fn(),
  snapshotCreateManyMock: vi.fn(),
  summaryFindUniqueMock: vi.fn(),
  summaryFindManyMock: vi.fn(),
  summaryUpsertMock: vi.fn(),
  generateStructuredMock: vi.fn(),
  historyCountMock: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    dailyColumn: {
      findUnique: columnFindUniqueMock,
      findMany: columnFindManyMock,
      upsert: columnUpsertMock,
    },
    dailyDigest: { findMany: digestFindManyMock, upsert: digestUpsertMock },
    favoriteRepo: { findMany: favoritesFindManyMock },
    releaseSummary: {
      findUnique: summaryFindUniqueMock,
      findMany: summaryFindManyMock,
      upsert: summaryUpsertMock,
    },
    repoHistory: { count: historyCountMock },
    repoStarSnapshot: { createMany: snapshotCreateManyMock },
  },
}));

vi.mock('@/lib/github/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/github/client')>()),
  fetchReleases: fetchReleasesMock,
  fetchRepository: fetchRepositoryMock,
  searchTrendingRepositories: searchTrendingRepositoriesMock,
}));

vi.mock('@/lib/gemini/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gemini/client')>()),
  generateStructured: generateStructuredMock,
}));

/** cronの発火時刻。当日窓 = (2026-07-24T21:00Z, 2026-07-25T21:00Z] */
const NOW = new Date('2026-07-25T21:00:30Z');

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

const REPOSITORY: Repository = {
  id: 1,
  name: 'next.js',
  full_name: 'vercel/next.js',
  owner: { login: 'vercel', avatar_url: 'https://avatars.example/vercel.png' },
  html_url: 'https://github.com/vercel/next.js',
  description: null,
  language: 'TypeScript',
  stargazers_count: 1234,
  forks_count: 1,
  open_issues_count: 1,
  created_at: '2020-01-01T00:00:00Z',
  pushed_at: '2026-07-25T00:00:00Z',
};

const STRUCTURED = {
  headline: 'Turbopack既定化',
  lede: 'ビルドの既定がTurbopackに切り替わった。',
  lines: ['Turbopackが既定に', 'PPRが安定版に', '画像最適化のメモリを削減'],
  hasBreaking: true,
  section: 'フレームワーク',
};
const COLUMN = { paragraphs: ['一段落目である。', '二段落目である。'] };

const isColumnPrompt = (prompt: unknown) => String(prompt).includes('観測手記');
const columnCalls = () =>
  generateStructuredMock.mock.calls.filter(([prompt]) => isColumnPrompt(prompt));

/** 同一リポジトリを2ユーザーが購読している状態（＝手記の素材が重複しないことの検証に使う） */
const FAVORITE_USER1 = {
  userId: 'user_1',
  owner: 'vercel',
  name: 'next.js',
  fullName: 'vercel/next.js',
};
const FAVORITE_USER2 = { ...FAVORITE_USER1, userId: 'user_2' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  favoritesFindManyMock.mockResolvedValue([FAVORITE_USER1, FAVORITE_USER2]);
  fetchReleasesMock.mockResolvedValue([release({})]);
  fetchRepositoryMock.mockResolvedValue(REPOSITORY);
  searchTrendingRepositoriesMock.mockResolvedValue({
    total_count: 0,
    incomplete_results: false,
    items: [],
  });
  snapshotCreateManyMock.mockImplementation(({ data }: { data: unknown[] }) =>
    Promise.resolve({ count: data.length })
  );
  digestFindManyMock.mockResolvedValue([]);
  digestUpsertMock.mockResolvedValue({});
  summaryFindUniqueMock.mockResolvedValue(null);
  summaryFindManyMock.mockResolvedValue([]);
  summaryUpsertMock.mockImplementation(({ create }: { create: Record<string, unknown> }) =>
    Promise.resolve({ id: 'rs_1', createdAt: new Date(), ...create })
  );
  columnFindUniqueMock.mockResolvedValue(null);
  columnFindManyMock.mockResolvedValue([]);
  columnUpsertMock.mockImplementation(({ create }: { create: Record<string, unknown> }) =>
    Promise.resolve({ id: 'dc_1', createdAt: new Date(), ...create })
  );
  // 依存の系譜（#60）は「本日ぶん執筆済み」に固定して眠らせる（手記の検証を汚さない）
  historyCountMock.mockResolvedValue(1);
  generateStructuredMock.mockImplementation((prompt: string) =>
    Promise.resolve(
      isColumnPrompt(prompt)
        ? { data: COLUMN, text: JSON.stringify(COLUMN), model: 'gemini-2.5-flash' }
        : { data: STRUCTURED, text: JSON.stringify(STRUCTURED), model: 'gemini-2.5-flash' }
    )
  );
});

describe('runDailyDigest の観測手記フェーズ（Issue #59）', () => {
  it('窓ごとに1本組み、素材の無い窓は休載として報告する', async () => {
    // 既定フィクスチャのリリースは当日窓にしか無いので、前日窓は休載になる
    const result = await runDailyDigest(NOW);

    expect(result.columns).toEqual([
      { date: '2026-07-24', status: 'holiday' },
      { date: '2026-07-25', status: 'generated' },
    ]);
    expect(columnCalls()).toHaveLength(1);
  });

  it('素材ゼロの日はAIを呼ばずDBにも書かない（休載）', async () => {
    fetchReleasesMock.mockResolvedValue([release({ published_at: '2026-07-20T00:00:00Z' })]);

    const result = await runDailyDigest(NOW);

    expect(columnCalls()).toHaveLength(0);
    expect(columnUpsertMock).not.toHaveBeenCalled();
    expect(result.columns.every((column) => column.status === 'holiday')).toBe(true);
  });

  it('2ユーザーが同じ銘柄を購読していても生成は1回（ユーザー数に比例しない）', async () => {
    await runDailyDigest(NOW);

    // 朝刊はユーザーごとに2本書かれるが、手記はグローバルなので1本
    expect(digestUpsertMock).toHaveBeenCalledTimes(2);
    expect(columnCalls()).toHaveLength(1);
  });

  it('既に手記のある日は生成せず、既存行を書き換えない（過去は書き換えない）', async () => {
    columnFindUniqueMock.mockResolvedValue({
      cacheKey: 'column:2026-07-25',
      content: '既存の手記である。\n二段落目である。',
    });

    const result = await runDailyDigest(NOW);

    expect(columnCalls()).toHaveLength(0);
    expect(columnUpsertMock).not.toHaveBeenCalled();
    expect(result.columns[1]).toEqual({ date: '2026-07-25', status: 'cached' });
  });

  it('前日窓に素材があれば、その日の手記を翌日のcronが埋める（バックフィル）', async () => {
    fetchReleasesMock.mockResolvedValue([
      release({ id: 1, tag_name: 'v0.9.0', published_at: '2026-07-24T10:00:00Z' }), // 前日窓
      release({ id: 2, tag_name: 'v1.0.0', published_at: '2026-07-25T10:00:00Z' }), // 当日窓
    ]);

    const result = await runDailyDigest(NOW);

    expect(result.columns).toEqual([
      { date: '2026-07-24', status: 'generated' },
      { date: '2026-07-25', status: 'generated' },
    ]);
    // 窓ごとに素材が分かれている＝48時間の結合窓を渡していない（両日が同文になる事故の回帰防止）
    expect(columnCalls()[0][0]).toContain('v0.9.0');
    expect(columnCalls()[0][0]).not.toContain('v1.0.0');
    expect(columnCalls()[1][0]).toContain('v1.0.0');
    expect(columnCalls()[1][0]).not.toContain('v0.9.0');
  });

  it('手記の生成に失敗しても朝刊は配達され、失敗として報告される', async () => {
    generateStructuredMock.mockImplementation((prompt: string) =>
      isColumnPrompt(prompt)
        ? Promise.reject(new Error('gemini down'))
        : Promise.resolve({ data: STRUCTURED, text: '', model: 'gemini-2.5-flash' })
    );

    const result = await runDailyDigest(NOW);

    expect(digestUpsertMock).toHaveBeenCalledTimes(2);
    expect(result.windows[1].digests.created).toBe(2);
    expect(result.columns[1]).toEqual({ date: '2026-07-25', status: 'failed' });
  });

  it('構造化に失敗した出力は保存しない（縮退テキストを一面へ焼き付けない）', async () => {
    generateStructuredMock.mockImplementation((prompt: string) =>
      Promise.resolve(
        isColumnPrompt(prompt)
          ? { data: null, text: '形の崩れた散文', model: 'gemini-2.5-flash' }
          : { data: STRUCTURED, text: '', model: 'gemini-2.5-flash' }
      )
    );

    const result = await runDailyDigest(NOW);

    expect(columnUpsertMock).not.toHaveBeenCalled();
    expect(result.columns[1]).toEqual({ date: '2026-07-25', status: 'degraded' });
  });

  it('手記フェーズごと落ちても朝刊は配達される（隔離の最後の砦）', async () => {
    columnFindUniqueMock.mockImplementation(() => {
      throw new Error('db down');
    });

    const result = await runDailyDigest(NOW);

    expect(digestUpsertMock).toHaveBeenCalledTimes(2);
    // 窓単位のcatchが受けるので、フェーズは失敗として報告されつつ朝刊は無傷
    expect(result.columns.every((column) => column.status === 'failed')).toBe(true);
  });

  it('手記は朝刊を配り終えてから組む（タイムアウト時に本体を先に確定させる）', async () => {
    await runDailyDigest(NOW);

    const lastDigestWrite = Math.max(...digestUpsertMock.mock.invocationCallOrder);
    expect(lastDigestWrite).toBeLessThan(columnUpsertMock.mock.invocationCallOrder[0]);
  });

  it('保存はcacheKey先勝ちで、updateを空にして既存行を変異させない', async () => {
    await runDailyDigest(NOW);

    expect(columnUpsertMock).toHaveBeenCalledTimes(1);
    const call = columnUpsertMock.mock.calls[0][0];
    expect(call.where).toEqual({ cacheKey: 'column:2026-07-25' });
    expect(call.update).toEqual({});
    expect(call.create).toMatchObject({
      cacheKey: 'column:2026-07-25',
      content: '一段落目である。\n二段落目である。',
      promptVersion: 1,
      model: 'gemini-2.5-flash',
    });
  });
});
