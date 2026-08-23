import type { DailyColumn, ReleaseSummary } from '@prisma/client';
import { digestDayOf, releasesInWindow, type DigestWindow } from '@/lib/digest-window';
import { generateStructured } from '@/lib/gemini/client';
import {
  COLUMN_MATERIAL_LIMIT,
  COLUMN_MATERIAL_MAX_CHARS,
  COLUMN_RECENT_LIMIT,
  DAILY_COLUMN_PROMPT_VERSION,
  composeColumnText,
  dailyColumnResponseSchema,
  parseStructuredDailyColumn,
} from '@/lib/gemini/column';
import { buildDailyColumnPrompt, type ColumnMaterialEntry } from '@/lib/gemini/prompts';
import { dailyColumnKey, releaseSummaryKey } from '@/lib/github/cache-key';
import type { Release } from '@/lib/github/schemas';
import { summaryParagraphs } from '@/lib/paper';
import { prisma } from '@/lib/prisma';

// 観測手記（Issue #59）の生成フェーズ。DailyColumn への**唯一の書き込み口**（ai-cost-guard準拠）。
// 素材は全ユーザー横断でユニーク化された窓内リリースの共有要約だけで、userId はこのファイルに届かない
// ＝ cacheKey がグローバル（column:YYYY-MM-DD）であることがコードの形で担保される。
// AI呼び出しは「まだ手記の無い日」1日につき1回。cron 1実行あたり最大2回（当日窓＋前日窓のバックフィル）。

/** 素材の引き当てに使うリポジトリ。FavoriteRepo から必要な3列だけを受ける */
export type ColumnRepoRef = { owner: string; repo: string; fullName: string };

/** 素材の引き当てに使う共有要約。ReleaseSummary から必要な列だけを受ける */
export type ColumnSummaryRef = Pick<
  ReleaseSummary,
  'summary' | 'headline' | 'hasBreaking' | 'section'
>;

/** 素材の組み立て結果。件数上限で落とした分は本数だけプロンプトに報せる（黙って切らない） */
export type ColumnMaterial = {
  entries: ColumnMaterialEntry[];
  omittedCount: number;
};

export type EnsureDailyColumnResult =
  | { status: 'cached'; record: DailyColumn }
  | { status: 'generated'; record: DailyColumn }
  /** 素材ゼロ ＝ 休載。行を作らない（AI呼び出しもしない） */
  | { status: 'holiday' }
  /** 構造化に失敗。書かずに翌日のバックフィルへ回す */
  | { status: 'degraded' };

/** 窓ごとの手記フェーズの結果。cronのレスポンスに載る（holiday と failed を区別するのが要点） */
export type DailyColumnWindowResult = {
  date: string;
  status: EnsureDailyColumnResult['status'] | 'failed';
};

/**
 * 窓内のリリースと共有要約から手記の素材を組む（純関数）。
 *
 * `repos` は cron が全ユーザー横断でユニーク化した一覧、`releasesInThisWindow` は
 * **その窓だけにスコープ済み**のリリース（48時間の結合窓を渡すと前日と当日の手記が
 * ほぼ同文になり、他のどこも気づかない）。
 * 見出しの無い要約（旧世代・縮退保存）は素材から外す —— 形が揃わず、
 * 「要約に書かれた範囲で」の担保も緩むため。
 */
export function composeColumnMaterial(args: {
  repos: readonly ColumnRepoRef[];
  releasesInThisWindow: ReadonlyMap<string, Release[]>;
  summariesByKey: ReadonlyMap<string, ColumnSummaryRef>;
}): ColumnMaterial {
  const found: (ColumnMaterialEntry & { publishedAt: string })[] = [];
  for (const repo of args.repos) {
    const releases =
      args.releasesInThisWindow.get(`${repo.owner}/${repo.repo}`.toLowerCase()) ?? [];
    for (const release of releases) {
      if (!release.published_at) continue;
      const summary = args.summariesByKey.get(
        releaseSummaryKey(repo.owner, repo.repo, release.tag_name)
      );
      if (!summary?.headline) continue;
      found.push({
        fullName: repo.fullName,
        tagName: release.tag_name,
        headline: summary.headline,
        lines: summaryParagraphs(summary.summary),
        hasBreaking: summary.hasBreaking,
        section: summary.section,
        publishedAt: release.published_at,
      });
    }
  }

  // 並びは紙面の「最大」の決定則（pickFrontPage）と揃える。手記の書き出しと一面トップの
  // 主題が食い違わないようにするためで、同点は fullName で安定化させる
  found.sort((a, b) => {
    if (a.hasBreaking !== b.hasBreaking) return a.hasBreaking === true ? -1 : 1;
    const byDate = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    if (byDate !== 0) return byDate;
    return a.fullName.localeCompare(b.fullName);
  });

  // 二重の帯（件数・総字数）で入力を有界にする。落とすのは末尾＝重要度の低いほうから
  const capped = found.slice(0, COLUMN_MATERIAL_LIMIT);
  const entries: ColumnMaterialEntry[] = [];
  let chars = 0;
  for (const { publishedAt: _publishedAt, ...entry } of capped) {
    chars += entry.headline.length + entry.lines.reduce((sum, line) => sum + line.length, 0);
    if (chars > COLUMN_MATERIAL_MAX_CHARS && entries.length > 0) break;
    entries.push(entry);
  }
  return { entries, omittedCount: found.length - entries.length };
}

/**
 * その日の観測手記を返す。キャッシュファーストで、未生成のときだけGeminiを1回呼ぶ。
 * **更新経路は無い**（upsert の update は空）＝ 既存の号は決して書き換わらない。
 * 欠けた日だけを翌日のcronが1回埋める（#36 の朝刊バックフィルと違い「改善による上書き」はしない）。
 */
export async function ensureDailyColumn(input: {
  day: string;
  material: ColumnMaterial;
}): Promise<EnsureDailyColumnResult> {
  const date = new Date(`${input.day}T00:00:00.000Z`);
  const cacheKey = dailyColumnKey(date);

  const cached = await prisma.dailyColumn.findUnique({ where: { cacheKey } });
  if (cached) return { status: 'cached', record: cached };

  // 素材が無い日は書かない（休載）。一面は既に「静かな朝である」を報じている
  if (input.material.entries.length === 0) return { status: 'holiday' };

  // 切り口の反復を避けるための近日の手記（生成済みキャッシュの読み取りのみ。
  // AI呼び出し回数は増えない ＝ #58 の近号見出しと同じ理屈）
  const recentRows = await prisma.dailyColumn.findMany({
    where: { date: { lt: date } },
    orderBy: { date: 'desc' },
    take: COLUMN_RECENT_LIMIT,
    select: { content: true },
  });
  const recentOpenings = recentRows
    .map((row) => firstSentenceOf(row.content))
    .filter((opening) => opening !== '');

  const prompt = buildDailyColumnPrompt({
    day: input.day,
    material: input.material.entries,
    recentOpenings,
    omittedCount: input.material.omittedCount,
  });
  const { data, model } = await generateStructured(prompt, {
    responseSchema: dailyColumnResponseSchema,
    validate: parseStructuredDailyColumn,
  });

  // parseStructuredDailyColumn が縮退テキストを返さない契約なので通常ここへは来ない
  // （全滅時は GeminiAPIError が投げられる）が、generateStructured は「投げずに縮退を返す」
  // 経路を持つ関数なので防御的に分岐を置く。落とすと形の崩れた塊が content に入り、
  // 修復経路の無いまま一面に載り続ける
  if (!data) return { status: 'degraded' };

  const content = composeColumnText(data.paragraphs);
  // DoD検証用: 生成が発生したときだけこのログが出る（キャッシュヒット時は出ない）
  console.info(
    `[column] generated cacheKey=${cacheKey} model=${model} paragraphs=${data.paragraphs.length} material=${input.material.entries.length}`
  );

  // 並行実行で両方が生成しても先勝ち。update が空なので行は決して変異しない
  const record = await prisma.dailyColumn.upsert({
    where: { cacheKey },
    create: {
      cacheKey,
      date,
      content,
      promptVersion: DAILY_COLUMN_PROMPT_VERSION,
      model,
    },
    update: {},
  });
  return { status: 'generated', record };
}

/**
 * cronの手記フェーズ。窓を**古い順**に回すので、この実行で前日窓を埋めた場合は
 * その書き出しが当日窓の反復回避の文脈になる。窓ごとの失敗は他の窓を巻き込まない。
 */
export async function runDailyColumns(args: {
  windows: readonly DigestWindow[];
  repos: readonly ColumnRepoRef[];
  releasesByRepo: ReadonlyMap<string, Release[]>;
  summariesByKey: ReadonlyMap<string, ColumnSummaryRef>;
}): Promise<DailyColumnWindowResult[]> {
  const results: DailyColumnWindowResult[] = [];
  for (const window of args.windows) {
    const day = digestDayOf(window);
    try {
      const material = composeColumnMaterial({
        repos: args.repos,
        releasesInThisWindow: scopeToWindow(args.releasesByRepo, window),
        summariesByKey: args.summariesByKey,
      });
      const outcome = await ensureDailyColumn({ day, material });
      results.push({ date: day, status: outcome.status });
    } catch (error) {
      // 1窓の失敗で他の窓（＝バックフィル）を止めない。翌日のcronが再試行する
      console.error(`[column] generation failed date=${day}:`, error);
      results.push({ date: day, status: 'failed' });
    }
  }
  return results;
}

/** リリースを1つの窓へスコープし直す。朝刊の組み立てと手記が同じ1式を使う（ずれ防止） */
export function scopeToWindow(
  releasesByRepo: ReadonlyMap<string, Release[]>,
  window: DigestWindow
): Map<string, Release[]> {
  return new Map(
    [...releasesByRepo].map(([key, releases]) => [key, releasesInWindow(releases, window)])
  );
}

/** 手記の書き出し（1文目）。反復回避の参考としてプロンプトへ渡すためだけに使う */
function firstSentenceOf(content: string): string {
  const [firstParagraph = ''] = content.split('\n');
  const end = firstParagraph.search(/[。．]/);
  return (end === -1 ? firstParagraph : firstParagraph.slice(0, end + 1)).trim();
}
