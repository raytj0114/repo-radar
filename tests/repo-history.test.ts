import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Release, Repository } from '@/lib/github/schemas';
import {
  composeHistoryMaterial,
  ensureRepoHistory,
  HISTORY_EXCERPT_BODY_CHARS,
  HISTORY_MAJOR_EXCERPT_LIMIT,
  HISTORY_RELEASE_FETCH,
  HISTORY_TIMELINE_CAP,
  isMajorTag,
  pickNextHistoryRepo,
  pickSerialInstallment,
  runRepoHistoryPhase,
  serialPeriodFor,
  type HistoryRepoRef,
} from '@/lib/repo-history';

const {
  historyFindUniqueMock,
  historyFindManyMock,
  historyCountMock,
  historyUpsertMock,
  fetchReleasesMock,
  fetchRepositoryMock,
  generateStructuredMock,
} = vi.hoisted(() => ({
  historyFindUniqueMock: vi.fn(),
  historyFindManyMock: vi.fn(),
  historyCountMock: vi.fn(),
  historyUpsertMock: vi.fn(),
  fetchReleasesMock: vi.fn(),
  fetchRepositoryMock: vi.fn(),
  generateStructuredMock: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    repoHistory: {
      findUnique: historyFindUniqueMock,
      findMany: historyFindManyMock,
      count: historyCountMock,
      upsert: historyUpsertMock,
    },
  },
}));

vi.mock('@/lib/github/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/github/client')>()),
  fetchReleases: fetchReleasesMock,
  fetchRepository: fetchRepositoryMock,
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
    html_url: 'https://github.com/expressjs/express/releases/tag/v1.0.0',
    published_at: '2020-01-01T00:00:00Z',
    ...overrides,
  };
}

const REPOSITORY: Repository = {
  id: 1,
  name: 'express',
  full_name: 'expressjs/express',
  owner: { login: 'expressjs', avatar_url: 'https://example.com/a.png' },
  html_url: 'https://github.com/expressjs/express',
  description: 'Fast, unopinionated, minimalist web framework',
  language: 'JavaScript',
  stargazers_count: 65000,
  forks_count: 100,
  open_issues_count: 5,
  created_at: '2009-06-26T18:56:01Z',
  pushed_at: '2026-08-01T00:00:00Z',
};

const HISTORY = {
  title: 'express——十年の静止、その後',
  paragraphs: ['一段落目である。', '二段落目である。'],
};

describe('isMajorTag', () => {
  it('x.0.0 の形（v付き・素・monorepoの pkg@x.0.0）をメジャーと判定する', () => {
    expect(isMajorTag('v5.0.0')).toBe(true);
    expect(isMajorTag('5.0.0')).toBe(true);
    expect(isMajorTag('express@5.0.0')).toBe(true);
    expect(isMajorTag('@prisma/client@6.0.0')).toBe(true);
  });

  it('マイナー・パッチ・プレリリース形はメジャーとしない', () => {
    expect(isMajorTag('v5.1.0')).toBe(false);
    expect(isMajorTag('v5.0.1')).toBe(false);
    expect(isMajorTag('v5.0.0-rc.1')).toBe(false);
    expect(isMajorTag('v5.0.0-beta')).toBe(false);
    expect(isMajorTag('nightly-2026')).toBe(false);
  });
});

describe('composeHistoryMaterial', () => {
  it('年表は全リリースを古い順に、published_at の無いリリースは外す', () => {
    const material = composeHistoryMaterial(REPOSITORY, [
      release({ id: 2, tag_name: 'v2.0.0', published_at: '2022-06-01T00:00:00Z' }),
      release({ id: 1, tag_name: 'v1.0.0', published_at: '2020-01-01T00:00:00Z' }),
      release({ id: 3, tag_name: 'v2.1.0', published_at: null }),
    ]);

    expect(material.timeline).toEqual([
      { tagName: 'v1.0.0', publishedAt: '2020-01-01' },
      { tagName: 'v2.0.0', publishedAt: '2022-06-01' },
    ]);
    expect(material.fullName).toBe('expressjs/express');
    expect(material.createdAt).toBe('2009-06-26');
    expect(material.stars).toBe(65000);
  });

  it('本文抜粋はメジャーと直近のみ。それ以外は年表のみに落とし、落とした数を報せる', () => {
    // v1.1.0〜v1.10.0 のマイナー10本 + メジャー v2.0.0。直近3本 = v1.9.0, v1.10.0, v2.0.0
    const releases = [
      ...Array.from({ length: 10 }, (_, i) =>
        release({
          id: i + 1,
          tag_name: `v1.${i + 1}.0`,
          body: `minor notes ${i}`,
          published_at: `2020-0${Math.floor(i / 4) + 1}-0${(i % 4) + 1}T00:00:00Z`,
        })
      ),
      release({
        id: 11,
        tag_name: 'v2.0.0',
        body: 'major notes',
        published_at: '2021-01-01T00:00:00Z',
      }),
    ];
    const material = composeHistoryMaterial(REPOSITORY, releases);

    expect(material.timeline).toHaveLength(11);
    expect(material.excerpts.map((entry) => entry.tagName)).toEqual([
      'v1.9.0',
      'v1.10.0',
      'v2.0.0',
    ]);
    // 本文を持つ11本のうち抜粋3本 → 8本は年表のみ
    expect(material.excerptOmittedCount).toBe(8);
  });

  it('メジャーが上限を超えたら弧の両端（最初のほうと最近のほう）を残す', () => {
    const majors = Array.from({ length: 12 }, (_, i) =>
      release({
        id: i + 1,
        tag_name: `v${i + 1}.0.0`,
        body: `major ${i + 1}`,
        published_at: `20${String(10 + i).padStart(2, '0')}-01-01T00:00:00Z`,
      })
    );
    const material = composeHistoryMaterial(REPOSITORY, majors);

    const tags = material.excerpts.map((entry) => entry.tagName);
    // 先頭側 ceil(8/2)=4本 + 末尾側 floor(8/2)=4本（直近3本は末尾側と重なる）
    expect(tags).toEqual([
      'v1.0.0',
      'v2.0.0',
      'v3.0.0',
      'v4.0.0',
      'v9.0.0',
      'v10.0.0',
      'v11.0.0',
      'v12.0.0',
    ]);
    expect(tags.length).toBe(HISTORY_MAJOR_EXCERPT_LIMIT);
  });

  it('長い本文は1件の上限字数で切り、省略の断りを付ける', () => {
    const material = composeHistoryMaterial(REPOSITORY, [
      release({ body: 'x'.repeat(HISTORY_EXCERPT_BODY_CHARS + 100) }),
    ]);
    expect(material.excerpts[0].body).toHaveLength(
      HISTORY_EXCERPT_BODY_CHARS + '\n...(以下省略)'.length
    );
    expect(material.excerpts[0].body.endsWith('...(以下省略)')).toBe(true);
  });

  it('取得が上限いっぱいのとき timelineTruncated を立てる（最古行を誕生と読ませない断りの材料）', () => {
    const many = Array.from({ length: HISTORY_TIMELINE_CAP }, (_, i) =>
      release({ id: i + 1, tag_name: `v1.${i}.0`, published_at: '2020-01-01T00:00:00Z' })
    );
    expect(composeHistoryMaterial(REPOSITORY, many).timelineTruncated).toBe(true);
    expect(composeHistoryMaterial(REPOSITORY, many.slice(0, 10)).timelineTruncated).toBe(false);
  });

  it('本文なしのリリースは年表には載るが抜粋の分母に入らない', () => {
    const material = composeHistoryMaterial(REPOSITORY, [
      release({ id: 1, tag_name: 'v1.0.0', body: '' }),
      release({ id: 2, tag_name: 'v1.1.0', body: null, published_at: '2020-02-01T00:00:00Z' }),
    ]);
    expect(material.timeline).toHaveLength(2);
    expect(material.excerpts).toHaveLength(0);
    expect(material.excerptOmittedCount).toBe(0);
  });
});

describe('serialPeriodFor', () => {
  it('紙面期間は帰属日の21:00Zから24時間（朝刊の収集窓とは1日ずれた別物）', () => {
    const period = serialPeriodFor('2026-08-20');
    expect(period.start.toISOString()).toBe('2026-08-20T21:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-08-21T21:00:00.000Z');
  });
});

describe('pickSerialInstallment', () => {
  const row = (id: string, createdAt: string) => ({ id, createdAt: new Date(createdAt) });
  const R1 = row('h1', '2026-08-01T21:00:10Z');
  const R2 = row('h2', '2026-08-02T21:00:10Z');
  const R3 = row('h3', '2026-08-03T21:00:10Z');

  it('行が無ければ null（連載欄は出ない・深夜便は休止告知）', () => {
    expect(pickSerialInstallment([], '2026-08-20')).toBeNull();
  });

  it('当日の紙面期間に生まれた行があればその回（新作優先）', () => {
    // cron発火は21:00過ぎ。R3 は 8/3 21:00:10 生まれ = 帰属日 2026-08-03 の紙面期間内
    const picked = pickSerialInstallment([R1, R2, R3], '2026-08-03');
    expect(picked).toEqual({ row: R3, installmentNumber: 3, total: 3 });
  });

  it('新作が無い日は通算日数 mod 総数で日替わり再掲し、回番号は初出時の番号を保つ', () => {
    const days = ['2026-08-20', '2026-08-21', '2026-08-22'];
    const picks = days.map((day) => pickSerialInstallment([R3, R1, R2], day));
    // 3日で3回が一巡し、毎日別の回になる
    expect(new Set(picks.map((pick) => pick?.row.id)).size).toBe(3);
    // 回番号は入力順でなく執筆順（createdAt昇順）の位置
    for (const pick of picks) {
      expect(pick?.installmentNumber).toBe(['h1', 'h2', 'h3'].indexOf(pick!.row.id) + 1);
    }
  });

  it('同じ日は入力順に依らず同じ回（紙面と深夜便が同じ決定則を共有できる）', () => {
    const a = pickSerialInstallment([R1, R2, R3], '2026-08-21');
    const b = pickSerialInstallment([R3, R2, R1], '2026-08-21');
    expect(a?.row.id).toBe(b?.row.id);
  });
});

describe('pickNextHistoryRepo', () => {
  const ref = (fullName: string, favoritedAt: string): HistoryRepoRef => {
    const [owner, repo] = fullName.split('/');
    return { owner, repo, fullName, favoritedAt: new Date(favoritedAt) };
  };

  it('未執筆のうちお気に入り最古を選ぶ（tie は fullName）', () => {
    const repos = [
      ref('b/newer', '2026-08-02T00:00:00Z'),
      ref('a/older', '2026-08-01T00:00:00Z'),
      ref('c/same-day', '2026-08-01T00:00:00Z'),
    ];
    expect(pickNextHistoryRepo(repos, new Set())?.fullName).toBe('a/older');
    // a が執筆済みなら同日の c（fullName順）が先
    expect(pickNextHistoryRepo(repos, new Set(['history:a/older']))?.fullName).toBe('c/same-day');
  });

  it('全て執筆済みなら null', () => {
    const repos = [ref('a/b', '2026-08-01T00:00:00Z')];
    expect(pickNextHistoryRepo(repos, new Set(['history:a/b']))).toBeNull();
  });
});

describe('ensureRepoHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    historyFindUniqueMock.mockResolvedValue(null);
    fetchReleasesMock.mockResolvedValue([release({})]);
    fetchRepositoryMock.mockResolvedValue(REPOSITORY);
    generateStructuredMock.mockResolvedValue({
      data: HISTORY,
      text: JSON.stringify(HISTORY),
      model: 'gemini-3.6-flash',
    });
    historyUpsertMock.mockImplementation(({ create }: { create: Record<string, unknown> }) =>
      Promise.resolve({ id: 'h_1', createdAt: new Date(), ...create })
    );
  });

  const INPUT = { owner: 'expressjs', repo: 'express', fullName: 'expressjs/express' };

  it('キャッシュヒット時はGitHubにもGeminiにも触れない', async () => {
    historyFindUniqueMock.mockResolvedValue({ id: 'h_1', cacheKey: 'history:expressjs/express' });

    const result = await ensureRepoHistory(INPUT);

    expect(result.status).toBe('cached');
    expect(fetchReleasesMock).not.toHaveBeenCalled();
    expect(generateStructuredMock).not.toHaveBeenCalled();
    expect(historyUpsertMock).not.toHaveBeenCalled();
  });

  it('未生成なら取得2リクエスト+生成1回で保存する（update は空 = 永久不変）', async () => {
    const result = await ensureRepoHistory(INPUT);

    expect(result.status).toBe('generated');
    expect(fetchReleasesMock).toHaveBeenCalledTimes(1);
    expect(fetchReleasesMock).toHaveBeenCalledWith('expressjs', 'express', HISTORY_RELEASE_FETCH);
    expect(fetchRepositoryMock).toHaveBeenCalledTimes(1);
    expect(fetchRepositoryMock).toHaveBeenCalledWith('expressjs', 'express');
    expect(generateStructuredMock).toHaveBeenCalledTimes(1);
    expect(historyUpsertMock).toHaveBeenCalledTimes(1);
    const call = historyUpsertMock.mock.calls[0][0];
    expect(call.where).toEqual({ cacheKey: 'history:expressjs/express' });
    expect(call.update).toEqual({});
    expect(call.create).toMatchObject({
      cacheKey: 'history:expressjs/express',
      fullName: 'expressjs/express',
      title: HISTORY.title,
      content: HISTORY.paragraphs.join('\n'),
      promptVersion: 3,
      model: 'gemini-3.6-flash',
    });
  });

  it('リポジトリ消滅（404）・リリースゼロは unavailable（生成しない・書かない）', async () => {
    fetchRepositoryMock.mockResolvedValue(null);
    expect((await ensureRepoHistory(INPUT)).status).toBe('unavailable');

    fetchRepositoryMock.mockResolvedValue(REPOSITORY);
    fetchReleasesMock.mockResolvedValue([]);
    expect((await ensureRepoHistory(INPUT)).status).toBe('unavailable');

    expect(generateStructuredMock).not.toHaveBeenCalled();
    expect(historyUpsertMock).not.toHaveBeenCalled();
  });

  it('構造化に失敗したら書かずに degraded（縮退テキストを永久キャッシュへ焼き付けない）', async () => {
    generateStructuredMock.mockResolvedValue({ data: null, text: '崩れた出力', model: 'x' });

    const result = await ensureRepoHistory(INPUT);

    expect(result.status).toBe('degraded');
    expect(historyUpsertMock).not.toHaveBeenCalled();
  });
});

describe('runRepoHistoryPhase', () => {
  const REPOS: HistoryRepoRef[] = [
    {
      owner: 'expressjs',
      repo: 'express',
      fullName: 'expressjs/express',
      favoritedAt: new Date('2026-08-01T00:00:00Z'),
    },
    {
      owner: 'vercel',
      repo: 'next.js',
      fullName: 'vercel/next.js',
      favoritedAt: new Date('2026-08-02T00:00:00Z'),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    historyCountMock.mockResolvedValue(0);
    historyFindManyMock.mockResolvedValue([]);
    historyFindUniqueMock.mockResolvedValue(null);
    fetchReleasesMock.mockResolvedValue([release({})]);
    fetchRepositoryMock.mockResolvedValue(REPOSITORY);
    generateStructuredMock.mockResolvedValue({
      data: HISTORY,
      text: JSON.stringify(HISTORY),
      model: 'gemini-3.6-flash',
    });
    historyUpsertMock.mockImplementation(({ create }: { create: Record<string, unknown> }) =>
      Promise.resolve({ id: 'h_1', createdAt: new Date(), ...create })
    );
  });

  it('未執筆の最古お気に入りを1本だけ書く', async () => {
    const result = await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: REPOS });

    expect(result).toEqual({ status: 'generated', fullName: 'expressjs/express' });
    expect(generateStructuredMock).toHaveBeenCalledTimes(1);
    // burst防止の照会は紙面期間（21:00Zから24時間）で行われる
    expect(historyCountMock).toHaveBeenCalledWith({
      where: {
        createdAt: {
          gte: new Date('2026-08-20T21:00:00.000Z'),
          lt: new Date('2026-08-21T21:00:00.000Z'),
        },
      },
    });
  });

  it('cronが21:00:05に書いた行がある状態で再実行しても2本目を書かない（burst防止）', async () => {
    // 帰属日 2026-08-20 の正規cronは 8/20 21:00:05 頃に行を書く。これは朝刊の収集窓
    // (8/19 21:00, 8/20 21:00] の外なので、収集窓で判定すると見逃す——紙面期間なら捕まる
    historyCountMock.mockImplementation(
      ({ where }: { where: { createdAt: { gte: Date; lt: Date } } }) => {
        const writtenAt = new Date('2026-08-20T21:00:05Z');
        return Promise.resolve(
          writtenAt >= where.createdAt.gte && writtenAt < where.createdAt.lt ? 1 : 0
        );
      }
    );

    const result = await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: REPOS });

    expect(result).toEqual({ status: 'skipped-today' });
    expect(generateStructuredMock).not.toHaveBeenCalled();
    expect(historyUpsertMock).not.toHaveBeenCalled();
  });

  it('全リポジトリ執筆済みなら all-written（AI呼び出しはリポジトリ数で頭打ち）', async () => {
    historyFindManyMock.mockResolvedValue([
      { cacheKey: 'history:expressjs/express' },
      { cacheKey: 'history:vercel/next.js' },
    ]);

    const result = await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: REPOS });

    expect(result).toEqual({ status: 'all-written' });
    expect(generateStructuredMock).not.toHaveBeenCalled();
  });

  it('お気に入りゼロなら no-repos（DBにも触れない）', async () => {
    const result = await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: [] });
    expect(result).toEqual({ status: 'no-repos' });
    expect(historyCountMock).not.toHaveBeenCalled();
  });

  it('生成の失敗・素材なしは failed として銘柄名つきで報せる（翌日も同じ銘柄で再試行）', async () => {
    generateStructuredMock.mockRejectedValue(new Error('boom'));
    expect(await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: REPOS })).toEqual({
      status: 'failed',
      fullName: 'expressjs/express',
    });

    generateStructuredMock.mockResolvedValue({ data: null, text: '', model: 'x' });
    expect(await runRepoHistoryPhase({ digestDay: '2026-08-20', repos: REPOS })).toEqual({
      status: 'failed',
      fullName: 'expressjs/express',
    });
  });
});
