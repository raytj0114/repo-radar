import type { RepoHistory } from '@prisma/client';
import { generateStructured } from '@/lib/gemini/client';
import {
  composeHistoryText,
  parseStructuredRepoHistory,
  repoHistoryResponseSchema,
  REPO_HISTORY_PROMPT_VERSION,
} from '@/lib/gemini/history';
import {
  buildRepoHistoryPrompt,
  type HistoryExcerptEntry,
  type RepoHistorySource,
} from '@/lib/gemini/prompts';
import { repoHistoryKey } from '@/lib/github/cache-key';
import { fetchReleases, fetchRepository } from '@/lib/github/client';
import type { Release, Repository } from '@/lib/github/schemas';
import { prisma } from '@/lib/prisma';

// 依存の系譜（Issue #60）。RepoHistory への**唯一の書き込み口**（ai-cost-guard準拠）。
// 1リポジトリ1回・永久キャッシュ + cron相乗りの1日1本輪番で、AI会計はリポジトリ数で頭打ち。
// 1回の生成が紙面の連載欄と深夜便の朗読の両方を賄う（統合設計）。

/**
 * 来歴のリリース取得幅（100件×3ページ=最大300件。従来はclient既定に依存していたが、
 * 「年表が全期間か」の判定に上限値が要るため明示する。DIGEST_RELEASE_FETCH と同じ作法）
 */
export const HISTORY_RELEASE_FETCH = { perPage: 100, maxPages: 3 } as const;

/** 年表の上限件数。これに達した年表は「これより前に遡る」可能性が高い（打ち切りの断りに使う） */
export const HISTORY_TIMELINE_CAP = HISTORY_RELEASE_FETCH.perPage * HISTORY_RELEASE_FETCH.maxPages;

/** 年表のみに畳まない本文抜粋の対象: 直近のリリース数 */
export const HISTORY_EXCERPT_RECENT_LIMIT = 3;

/** 本文抜粋に載せるメジャー（x.0.0）の上限。超えた分は来歴の弧の両端（最初と最近）を残す */
export const HISTORY_MAJOR_EXCERPT_LIMIT = 8;

/** 抜粋1件あたりの本文上限字数。編集長メモ: 全文は入力コスト以前に信号が薄まる */
export const HISTORY_EXCERPT_BODY_CHARS = 600;

/** 抜粋全体の総字数の帯（二枚目の帯。#59 の二重の帯と同じ設計） */
export const HISTORY_EXCERPT_MAX_CHARS = 6000;

/**
 * メジャーリリース（x.0.0）のタグ判定。
 * `v5.0.0` / `5.0.0` / monorepoの `pkg@5.0.0`・`@scope/pkg@5.0.0` を拾い、
 * `v5.0.0-rc.1` のようなプレリリース形は拾わない（節目は正式版の日付で刻む）
 */
export function isMajorTag(tagName: string): boolean {
  return /(?:^|@)v?\d+\.0\.0$/.test(tagName.trim());
}

/** 輪番・素材づくりに使うリポジトリ。favoritedAt は全ユーザー横断で最古のお気に入り日時 */
export type HistoryRepoRef = {
  owner: string;
  repo: string;
  fullName: string;
  favoritedAt: Date;
};

/**
 * 来歴の素材を組む（純関数）。編集長メモの間引き方針:
 * 来歴で効くのは「弧」（日付の刻み・メジャーの節目）なので、
 * - 年表: 全リリース（呼び出し側で最大300件）を古い順にタグ+日付のみで全載せ
 * - 本文抜粋: メジャー（上限あり・超過時は最初と最近を残す）+ 直近3件だけ。
 *   1件の上限字数と総字数の帯で二重に有界にし、落とした分は件数で報せる（黙って切らない）
 */
export function composeHistoryMaterial(
  repo: Repository,
  releases: readonly Release[]
): RepoHistorySource {
  const published = releases
    .filter(
      (release): release is Release & { published_at: string } => release.published_at !== null
    )
    .sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));

  const timeline = published.map((release) => ({
    tagName: release.tag_name,
    publishedAt: release.published_at.slice(0, 10),
  }));

  const withBody = published.filter((release) => (release.body ?? '').trim() !== '');

  // メジャーの節目。上限を超えたら弧の両端（最初のほうと最近のほう）を残して中間を落とす
  const majors = withBody.filter((release) => isMajorTag(release.tag_name));
  const keptMajors =
    majors.length <= HISTORY_MAJOR_EXCERPT_LIMIT
      ? majors
      : [
          ...majors.slice(0, Math.ceil(HISTORY_MAJOR_EXCERPT_LIMIT / 2)),
          ...majors.slice(-Math.floor(HISTORY_MAJOR_EXCERPT_LIMIT / 2)),
        ];
  const recent = withBody.slice(-HISTORY_EXCERPT_RECENT_LIMIT);

  // 古い順を保ったまま重複排除（直近がメジャーと重なることがある）
  const candidateIds = new Set([...keptMajors, ...recent].map((release) => release.id));
  const candidates = withBody.filter((release) => candidateIds.has(release.id));

  const excerpts: HistoryExcerptEntry[] = [];
  let chars = 0;
  for (const release of candidates) {
    const bodyFull = (release.body ?? '').trim();
    const body =
      bodyFull.length > HISTORY_EXCERPT_BODY_CHARS
        ? `${bodyFull.slice(0, HISTORY_EXCERPT_BODY_CHARS)}\n...(以下省略)`
        : bodyFull;
    chars += body.length;
    if (chars > HISTORY_EXCERPT_MAX_CHARS && excerpts.length > 0) break;
    excerpts.push({
      tagName: release.tag_name,
      publishedAt: release.published_at.slice(0, 10),
      name: release.name,
      body,
    });
  }

  return {
    fullName: repo.full_name,
    description: repo.description,
    createdAt: repo.created_at ? repo.created_at.slice(0, 10) : null,
    stars: repo.stargazers_count,
    timeline,
    // 取得が上限いっぱい ＝ 年表はこれより前に遡る可能性が高い。canary多発リポジトリでは
    // 300件が直近数週間ぶんにしかならず、断り無しだと最古の行を「最初のリリース」と
    // 誤読した弧が捏造される（別セッションレビューの指摘。draft除外で僅かに下振れするが、
    // 見出し側でも「全リリース」を名乗らないため取りこぼしても穴は小さい）
    timelineTruncated: releases.length >= HISTORY_TIMELINE_CAP,
    excerpts,
    excerptOmittedCount: withBody.length - excerpts.length,
  };
}

/**
 * 紙面期間: 帰属日 digestDay の紙面が読まれている実時間 `[digestDay 21:00Z, +24h)`。
 * **burst防止（runRepoHistoryPhase）と新作判定（pickSerialInstallment）は必ずこの1本を使う**。
 * 朝刊の収集窓 `(D-1 21:00, D 21:00]` とは別物: cronが履歴を書くのは窓終端の**後**
 * （D 21:00過ぎ）なので、収集窓で判定すると正規cronの行が「窓内」に入らず、
 * 同日の手動再実行が2本目を書けてしまう（「1日1本」の担保が抜ける）
 */
export function serialPeriodFor(digestDay: string): { start: Date; end: Date } {
  const start = new Date(`${digestDay}T21:00:00.000Z`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export type SerialInstallment<T> = {
  row: T;
  /** 「第N回」。執筆順（createdAt昇順）の位置+1。行は削除しないため再掲でも番号は安定 */
  installmentNumber: number;
  total: number;
};

/**
 * 当日の紙面・放送に載せる回を決める（純関数）。紙面と /radio が同じ1式を使うことで
 * 「同じ日は同じ回」＝1回の生成が両面を賄う統合設計を担保する。
 * - 当日の紙面期間内に生まれた行があればその回（新作優先。cronは1日1本なので高々1行）
 * - 無ければ帰属日の通算日数 mod 総数で日替わり再掲（IDEAS: 1回書けば永久に再掲できる）
 */
export function pickSerialInstallment<T extends { id: string; createdAt: Date }>(
  rows: readonly T[],
  digestDay: string
): SerialInstallment<T> | null {
  if (rows.length === 0) return null;
  const ordered = [...rows].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)
  );

  const period = serialPeriodFor(digestDay);
  const freshIndex = ordered.findIndex(
    (row) => row.createdAt >= period.start && row.createdAt < period.end
  );
  const index =
    freshIndex !== -1
      ? freshIndex
      : Math.floor(Date.parse(`${digestDay}T00:00:00.000Z`) / (24 * 60 * 60 * 1000)) %
        ordered.length;

  return { row: ordered[index], installmentNumber: index + 1, total: ordered.length };
}

export type EnsureRepoHistoryResult =
  | { status: 'cached'; record: RepoHistory }
  | { status: 'generated'; record: RepoHistory }
  /** 対象リポジトリが消えた・リリースが1件も無い ＝ 来歴の素材が存在しない */
  | { status: 'unavailable' }
  /** 構造化に失敗。書かずに翌日の輪番へ回す（縮退テキストは保存しない） */
  | { status: 'degraded' };

/**
 * リポジトリの来歴を返す。キャッシュファーストで、未生成のときだけ
 * GitHub取得（リリース最大300件+メタの2リクエスト）とGemini呼び出しを1回行う。
 * **更新経路は無い**（upsert の update は空）＝ 書かれた回は決して書き換わらない（原則9）。
 */
export async function ensureRepoHistory(input: {
  owner: string;
  repo: string;
  fullName: string;
}): Promise<EnsureRepoHistoryResult> {
  const cacheKey = repoHistoryKey(input.owner, input.repo);
  const cached = await prisma.repoHistory.findUnique({ where: { cacheKey } });
  if (cached) return { status: 'cached', record: cached };

  // 来歴は全期間が対象なのでData Cacheで良い。取得幅は明示定数（HISTORY_RELEASE_FETCH）
  const [releases, repo] = await Promise.all([
    fetchReleases(input.owner, input.repo, HISTORY_RELEASE_FETCH),
    fetchRepository(input.owner, input.repo),
  ]);
  if (releases === null || repo === null) {
    console.error(`[history] repository unavailable repo=${input.fullName}`);
    return { status: 'unavailable' };
  }

  const material = composeHistoryMaterial(repo, releases);
  if (material.timeline.length === 0) {
    // リリースが1件も無い ＝ 年表が組めない。書かずに残す（お気に入りが増えた将来に備え
    // 「執筆済みの空回」を焼き付けない）。輪番はこの銘柄で止まるが、これは観測对象の実態
    console.error(`[history] no published releases repo=${input.fullName}`);
    return { status: 'unavailable' };
  }

  const { data, model } = await generateStructured(buildRepoHistoryPrompt(material), {
    responseSchema: repoHistoryResponseSchema,
    validate: parseStructuredRepoHistory,
  });
  // parseStructuredRepoHistory は縮退テキストを返さない契約（全滅時は例外）だが、
  // generateStructured は「投げずに縮退を返す」経路を持つ関数なので防御的に分岐を置く
  if (!data) return { status: 'degraded' };

  const content = composeHistoryText(data.paragraphs);
  // DoD検証用: 生成が発生したときだけこのログが出る（キャッシュヒット時は出ない）
  console.info(
    `[history] generated cacheKey=${cacheKey} model=${model} title=${data.title} releases=${material.timeline.length}`
  );

  // 並行実行で両方が生成しても先勝ち。update が空なので行は決して変異しない
  const record = await prisma.repoHistory.upsert({
    where: { cacheKey },
    create: {
      cacheKey,
      fullName: input.fullName,
      title: data.title,
      content,
      promptVersion: REPO_HISTORY_PROMPT_VERSION,
      model,
    },
    update: {},
  });
  return { status: 'generated', record };
}

/** cronの輪番フェーズの結果。skipped-today と all-written と failed を区別して報せる */
export type RepoHistoryPhaseResult = {
  status: 'generated' | 'skipped-today' | 'all-written' | 'no-repos' | 'failed';
  fullName?: string;
};

/**
 * 未執筆のお気に入りを執筆順（お気に入り最古 favoritedAt 昇順・tie fullName）に1つ選ぶ（純関数）。
 * 「最古の未執筆」固定なので、特定リポジトリで生成が失敗し続けると輪番はそこで止まる——
 * 次候補への自動繰り上げは**しない**（会計と単純さを守る）。恒常failedはログで観測し手動対応
 */
export function pickNextHistoryRepo(
  repos: readonly HistoryRepoRef[],
  writtenKeys: ReadonlySet<string>
): HistoryRepoRef | null {
  const candidates = repos
    .filter((repo) => !writtenKeys.has(repoHistoryKey(repo.owner, repo.repo)))
    .sort(
      (a, b) =>
        a.favoritedAt.getTime() - b.favoritedAt.getTime() ||
        a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase())
    );
  return candidates[0] ?? null;
}

/**
 * cronの依存の系譜フェーズ（要約・手記の後に相乗り）。1回の実行で書くのは最大1本:
 * 当日の紙面期間（serialPeriodFor = burst防止と新作判定で共有）にすでに行が生まれていれば
 * 手動再実行でも2本目を書かない ＝ AI呼び出しは「1日1本 × 未執筆リポジトリが尽きるまで」で頭打ち。
 */
export async function runRepoHistoryPhase(args: {
  digestDay: string;
  repos: readonly HistoryRepoRef[];
}): Promise<RepoHistoryPhaseResult> {
  if (args.repos.length === 0) return { status: 'no-repos' };

  const period = serialPeriodFor(args.digestDay);
  const writtenToday = await prisma.repoHistory.count({
    where: { createdAt: { gte: period.start, lt: period.end } },
  });
  if (writtenToday > 0) return { status: 'skipped-today' };

  // 執筆済みの照会はお気に入り数で有界（cacheKeyのin句1回）
  const keys = args.repos.map((repo) => repoHistoryKey(repo.owner, repo.repo));
  const written = await prisma.repoHistory.findMany({
    where: { cacheKey: { in: keys } },
    select: { cacheKey: true },
  });
  const next = pickNextHistoryRepo(args.repos, new Set(written.map((row) => row.cacheKey)));
  if (next === null) return { status: 'all-written' };

  try {
    const outcome = await ensureRepoHistory(next);
    if (outcome.status === 'generated' || outcome.status === 'cached') {
      return { status: 'generated', fullName: next.fullName };
    }
    // unavailable / degraded は書かずに翌日へ（詳細は ensureRepoHistory がログ済み）
    return { status: 'failed', fullName: next.fullName };
  } catch (error) {
    console.error(`[history] generation failed repo=${next.fullName}:`, error);
    return { status: 'failed', fullName: next.fullName };
  }
}
