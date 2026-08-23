import { digestEntriesSchema, type DigestEntry } from '@/lib/digest';
import { dailyColumnKey, dailyDigestKey, releaseSummaryKey } from '@/lib/github/cache-key';
import {
  fetchRateLimit,
  GitHubRateLimitError,
  searchTrendingRepositories,
} from '@/lib/github/client';
import { settle } from '@/lib/github/concurrent';
import type { RateLimitSnapshot } from '@/lib/github/schemas';
import { loadLatestSignals } from '@/lib/latest-signals';
import {
  columnParagraphs,
  composeBriefs,
  composeMarket,
  listSilent,
  pickFrontPage,
  MARKET_WINDOW_DAYS,
  type MarketRow,
  type PaperDate,
  type StarPoint,
} from '@/lib/paper';
import { prisma } from '@/lib/prisma';
import { pickSerialInstallment } from '@/lib/repo-history';
import { loadStarHistories } from '@/lib/star-snapshot';
import { BriefList } from './brief-list';
import { ColumnBox, ColumnHoliday } from './column-box';
import { LeadArticle, LeadHoliday, LeadInvitation, SecondArticle } from './lead-article';
import { MarketTable } from './market-table';
import { SerialBox } from './serial-box';
import { SilenceTable } from './silence-table';
import { WeatherBox } from './weather-box';
import styles from './paper.module.css';

/** 相場欄の行数（紙面の組みに合わせる）。観測窓は採取と共有する `MARKET_WINDOW_DAYS` */
const MARKET_ROW_LIMIT = 6;

/** entries（朝刊形式）を検証して取り出す。旧形式・不正な形は空（一面は休載になる） */
function parseEntries(entries: unknown): DigestEntry[] {
  const parsed = digestEntriesSchema.safeParse(entries);
  return parsed.success ? parsed.data : [];
}

/**
 * 紙面の本文（一面・二番手・短信・相場・天気・沈黙）。遅い処理はすべてこの中に閉じ、
 * シェル（題字・日付行）の即時送出を妨げない。
 *
 * 縮退の方針: 紙面は「落ちない」。取得に失敗した欄は休載・観測休止の枠で報じ、
 * 他の欄は生かす（トレンド面のようにエラー境界へ全面で倒さない）。
 * レート枠はプール別（core=短信・沈黙 / search=相場）なので、縮退も欄別に起きる
 */
export async function PaperBody({ userId, paper }: { userId: string; paper: PaperDate }) {
  const now = new Date();
  const digestDate = new Date(`${paper.digestDay}T00:00:00.000Z`);

  // 互いに独立な取得は同時に投げる（docs/ARCHITECTURE.md「依存関係の無い取得は直列にawaitしない」）
  const [favorites, digestRow, columnRow, historyRows, marketSettled, weatherSettled] =
    await Promise.all([
      prisma.favoriteRepo.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      prisma.dailyDigest.findUnique({
        where: { cacheKey: dailyDigestKey(digestDate, userId) },
        select: { entries: true },
      }),
      // 観測手記（Issue #59）。cacheKeyにuserIdを含まないグローバルな1本を読むだけで、
      // ここからAI生成は絶対に発火させない（朝刊エントリと同じ読み取りのみの規律）
      prisma.dailyColumn.findUnique({
        where: { cacheKey: dailyColumnKey(digestDate) },
        select: { content: true },
      }),
      // 依存の系譜（Issue #60）。全回を引くのは回番号（執筆順の位置）を数えるためで、
      // 行数はリポジトリ数で頭打ち。ここからもAI生成は絶対に発火させない
      prisma.repoHistory.findMany({
        select: { id: true, title: true, content: true, createdAt: true },
      }),
      settle(
        searchTrendingRepositories({
          createdAfter: new Date(now.getTime() - MARKET_WINDOW_DAYS * 24 * 60 * 60 * 1000),
          perPage: MARKET_ROW_LIMIT,
        })
      ),
      settle(fetchRateLimit()),
    ]);

  const entries = digestRow ? parseEntries(digestRow.entries) : [];
  const { lead, second, featuredRepoKeys } = pickFrontPage(entries);

  const trendingItems = marketSettled.status === 'fulfilled' ? marketSettled.value.items : [];

  // お気に入り全銘柄の最新信号（旧タイムラインの取得を吸収。1リポジトリ1リクエスト）。
  // 深夜放送（/radio）の気象通報と同じ取得口を使い、fetchキャッシュを共有する。
  // 星数の履歴（相場欄の前日比。Issue #40）はDBのみを見るので、GitHub取得と一緒に待つ
  const [{ signals, rateLimited, failedCount }, historiesSettled] = await Promise.all([
    loadLatestSignals(favorites),
    settle(
      loadStarHistories(
        trendingItems.map((item) => item.full_name),
        paper.digestDay
      )
    ),
  ]);

  // 短信の1行目に使う共有要約（キャッシュの読み取りのみ。ここからAI生成は絶対に発火させない）
  const summaryKeys = signals.map((signal) =>
    releaseSummaryKey(signal.owner, signal.name, signal.tagName)
  );
  const summaryRows =
    summaryKeys.length > 0
      ? await prisma.releaseSummary.findMany({
          where: { cacheKey: { in: summaryKeys } },
          select: { cacheKey: true, summary: true },
        })
      : [];
  const firstLineByKey = new Map(
    summaryRows.map((row) => [row.cacheKey, row.summary.split('\n')[0] ?? null])
  );
  const signalsWithSummary = signals.map((signal) => ({
    ...signal,
    summaryFirstLine:
      firstLineByKey.get(releaseSummaryKey(signal.owner, signal.name, signal.tagName)) ?? null,
  }));

  const briefs = composeBriefs(signalsWithSummary, featuredRepoKeys, now);
  const silent = listSilent(signalsWithSummary, now);

  // 星数の履歴が引けなくても相場欄は落とさない（全銘柄が日割へ縮退する。捏造はしない）
  let histories: Map<string, StarPoint[]> = new Map();
  if (historiesSettled.status === 'fulfilled') {
    histories = historiesSettled.value;
  } else {
    console.error('[paper] star snapshot query failed:', historiesSettled.reason);
  }

  // 相場（searchプール）: レート上限はその旨を報じ、他の失敗はデータリンク不通として休載
  let market: MarketRow[] | null = null;
  let marketRateLimited = false;
  if (marketSettled.status === 'fulfilled') {
    market = composeMarket(trendingItems, histories, paper.digestDay, now);
  } else if (marketSettled.reason instanceof GitHubRateLimitError) {
    marketRateLimited = true;
  } else {
    console.error('[paper] trending fetch failed:', marketSettled.reason);
  }

  let weather: RateLimitSnapshot | null = null;
  if (weatherSettled.status === 'fulfilled') {
    weather = weatherSettled.value;
  } else {
    console.error('[paper] rate limit fetch failed:', weatherSettled.reason);
  }

  const hasFavorites = favorites.length > 0;

  // 観測手記の欄は「朝刊に記事がある朝」だけ出す（Issue #59）。
  // 当日リリース0件の朝（= entriesが空）と購読ゼロの読者には欄ごと出さない —— 一面が既に
  // 休載・御購読の御案内を報じているうえ、「観測域がありません」と告げる面の下に
  // 他人の観測域の随筆を刷るのは自己矛盾になる。
  // 記事があるのに手記だけ無い朝は、空白を隠さず休載として報じる（生成失敗・cron未達のほか、
  // 全リリースが本文なし・要約に見出しが無い＝素材が組めず休載になった朝もここに含まれる）
  // 判定の順序が要点: 手記の行はグローバルなので、読者自身の朝刊（entries）を先に見ないと
  // 購読ゼロの読者にも他人の観測域の随筆が出てしまう
  const columnBody = columnParagraphs(columnRow?.content ?? null);
  const columnNode =
    entries.length === 0 ? null : columnBody.length > 0 ? (
      <ColumnBox paragraphs={columnBody} />
    ) : (
      <ColumnHoliday />
    );
  const silence = <SilenceTable rows={silent} rateLimited={rateLimited} />;

  // 連載「依存の系譜」（Issue #60）。当日の回は /radio の深夜便と同じ決定則（同じ日は同じ回）。
  // 手記と違い**静かな朝（entriesが空）でも出す**——連載は当日のニュースと独立の読み物で、
  // 実新聞でも連載小説は当日の紙面の大小と無関係に載る（IDEAS案5「今日は動きがない、
  // だから古典を一本」の文芸版への同居形）。購読ゼロの読者に出さない理由は手記と同じ
  // （他人の観測域のコンテンツを「観測域がありません」の面に刷らない）
  const installment = pickSerialInstallment(historyRows, paper.digestDay);
  const serialNode =
    hasFavorites && installment !== null ? (
      <SerialBox
        installmentNumber={installment.installmentNumber}
        title={installment.row.title}
        paragraphs={columnParagraphs(installment.row.content)}
      />
    ) : null;

  return (
    <>
      {/* 観測域が空の朝は「報じる信号が無い」のではなく観測域そのものが無いので、
          休載ではなく御購読の御案内を一面に組む（Issue #65） */}
      <section className={`${styles.section} ${styles.noRule}`}>
        {lead ? <LeadArticle entry={lead} /> : hasFavorites ? <LeadHoliday /> : <LeadInvitation />}
      </section>

      <section className={styles.section}>
        {second ? (
          <div className={`${styles.row} ${styles.mid}`}>
            <div>
              <SecondArticle entry={second} />
            </div>
            <div>
              <BriefList
                lines={briefs}
                hasFavorites={hasFavorites}
                rateLimited={rateLimited}
                failedCount={failedCount}
              />
            </div>
          </div>
        ) : (
          <BriefList
            lines={briefs}
            hasFavorites={hasFavorites}
            rateLimited={rateLimited}
            failedCount={failedCount}
          />
        )}
      </section>

      {/* 下段はモック（02-broadsheet）の組み: 左=観測手記 / 右=相場・天気・沈黙。
          手記が組めない朝は左段が沈黙の表に戻り、下段は #59 以前の組みへ畳まれる */}
      <section className={styles.section}>
        <div className={`${styles.row} ${styles.low}`}>
          <div>{columnNode ?? silence}</div>
          <div>
            <MarketTable rows={market} rateLimited={marketRateLimited} />
            <WeatherBox snapshot={weather} />
            {columnNode !== null && silence}
          </div>
        </div>
        {serialNode}
      </section>
    </>
  );
}
