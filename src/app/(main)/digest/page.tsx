import type { Metadata } from 'next';
import Link from 'next/link';
import { DigestEntryList } from '@/components/features/digest/digest-entry-list';
import { Colophon } from '@/components/features/paper/colophon';
import { FoldedColumn } from '@/components/features/paper/column-box';
import { MenMasthead } from '@/components/features/paper/men-masthead';
import paperStyles from '@/components/features/paper/paper.module.css';
import { auth } from '@/lib/auth';
import { composeDigestOverview, digestEntriesSchema, type DigestEntry } from '@/lib/digest';
import { formatDateKanjiJa, toKanjiDigits } from '@/lib/format';
import { dailyColumnKey } from '@/lib/github/cache-key';
import { columnParagraphs, paperDateFor, paperDateForDigestDay } from '@/lib/paper';
import { prisma } from '@/lib/prisma';

// 縮刷版も紙面の一部なので、テンプレート（%s | RepoRadar）を使わない
export const metadata: Metadata = {
  title: { absolute: '縮刷版｜日刊 RepoRadar' },
};

const DIGEST_HISTORY_LIMIT = 30;

/** entries（朝刊形式）を検証して取り出す。旧形式・不正な形は null（contentのテキスト表示へ） */
function parseEntries(entries: unknown): DigestEntry[] | null {
  if (entries === null || entries === undefined) return null;
  const parsed = digestEntriesSchema.safeParse(entries);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

/**
 * 縮刷版（Issue #41、#67で合本に統一）: 過去号のアーカイブ組版。全号を合本行
 * 「日付　曜日　第N号　総括」（details）で綴じ、開くと目次（銘柄面への索引）が現れる。
 * 直近1号のみ初期展開。当日号は一面が丸ごと報じているため綴じない（役目は再読ではなく再発見。
 * 要約の全文は銘柄面のAI要約＝永久キャッシュが持つ）。
 * 号の日付は**発行朝**（帰属日の翌朝6:00 JST = `paperDateForDigestDay`）で刷る。
 * 創刊前（FOUNDING_DATE_JST より前）の記録は号数を持たず「創刊前の保存記録」の見出しの下に綴じる。
 *
 * 同一ページactionは無いのでストリーミング可の面だが、本文はDB1クエリのみで
 * シェル先行の恩恵が無いため、Suspense境界を持つのは一面だけに保つ（ユーザー裁定）
 */
export default async function DigestPage() {
  const session = await auth();
  if (!session?.user?.id) return null; // (main)/layout.tsx でリダイレクト済み

  const paper = paperDateFor(new Date());
  const digestsPromise = prisma.dailyDigest.findMany({
    // 当日号（帰属日 = paper.digestDay。窓の意味論は Issue #31）は一面にあるため綴じない。
    // lt は未来の帰属日（E2Eがシードする翌日窓）も同時に締め出す
    where: {
      userId: session.user.id,
      date: { lt: new Date(`${paper.digestDay}T00:00:00.000Z`) },
    },
    orderBy: { date: 'desc' },
    take: DIGEST_HISTORY_LIMIT,
  });
  // 空状態の案内を出し分けるため購読数も見る。互いに独立な取得は同時に投げるが、
  // 観測手記（Issue #59）だけは**この読者の号のcacheKeyで**引くため digests に連鎖させる。
  // 「グローバルな手記の直近30本」で引くと、手記は全ユーザーの活動日に立つぶん
  // 自分の30号より短い期間しか覆えず、古い号の手記が存在するのに静かに欠ける
  // （手記はユーザー非依存でも、どの号に綴じるかはこの読者の合本が決める）
  const [digests, columns, favoriteCount] = await Promise.all([
    digestsPromise,
    digestsPromise.then((rows) =>
      rows.length > 0
        ? prisma.dailyColumn.findMany({
            where: { cacheKey: { in: rows.map((row) => dailyColumnKey(row.date)) } },
            select: { cacheKey: true, content: true },
          })
        : []
    ),
    prisma.favoriteRepo.count({ where: { userId: session.user.id } }),
  ]);

  const columnByKey = new Map(columns.map((column) => [column.cacheKey, column.content]));
  const issues = digests.map((digest) => ({
    digest,
    issue: paperDateForDigestDay(digest.date.toISOString().slice(0, 10)),
    entries: parseEntries(digest.entries),
    column: columnParagraphs(columnByKey.get(dailyColumnKey(digest.date)) ?? null),
  }));
  // 日付降順・創刊日は固定の境界なので、創刊前の記録は必ず末尾に連続する（区分見出しは一度だけ）
  const firstPreFounding = issues.findIndex(({ issue }) => issue.issueNumber === null);

  return (
    <main className={paperStyles.backdrop}>
      <div className={paperStyles.paper}>
        <MenMasthead title="縮刷版" edition="保存版・直近三十号" />

        {issues.length === 0 ? (
          <section className={`${paperStyles.section} ${paperStyles.noRule}`}>
            <p className={paperStyles.kyusai}>
              縮刷版に綴じる号はまだ無い。購読銘柄に動きのあった朝、最初の一号が刷られる。
            </p>
            {/* 扉は観測域が空の読者にだけ出す（Issue #65）。購読済みで号がまだ無い読者に
                打つ手は無いので、休載の一行だけを報じて導線は出さない。
                行き先は一面の御案内と同じ星取帳＝購読の入口はこの一本に絞る */}
            {favoriteCount === 0 && (
              <p className={paperStyles.teaser}>
                <Link href="/favorites?star=1">星取帳から観測域をつくる</Link>
                <small className={paperStyles.repoDesc}>
                  観測銘柄を登録すると、翌朝から朝刊が組まれる。
                </small>
              </p>
            )}
          </section>
        ) : (
          issues.map(({ digest, issue, entries, column }, index) => (
            <section
              key={digest.id}
              className={`${paperStyles.section} ${index === 0 ? paperStyles.noRule : ''}`}
            >
              {index === firstPreFounding && (
                <h2 className={paperStyles.smallHd}>創刊前の保存記録</h2>
              )}
              <details className={paperStyles.toji} open={index === 0}>
                <summary>
                  {formatDateKanjiJa(issue.issuedAtIso)}
                  {issue.issueNumber !== null && <>　第{toKanjiDigits(issue.issueNumber)}号</>}
                  {entries && <small>{composeDigestOverview(entries)}</small>}
                </summary>
                {entries ? (
                  <DigestEntryList entries={entries} />
                ) : (
                  <p className={paperStyles.preLine}>{digest.content}</p>
                )}
                {/* その日の観測手記を目次の後に添える。手記の無い号は何も出さない
                    （縮刷版は再発見の面なので、号ごとの休載告知までは刷らない） */}
                {column.length > 0 && <FoldedColumn paragraphs={column} />}
              </details>
            </section>
          ))
        )}

        <Colophon userName={session.user.name} issueNumber={paper.issueNumber} current="digest" />
      </div>
    </main>
  );
}
