import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { dailyColumnKey, dailyDigestKey, repoHistoryKey } from '@/lib/github/cache-key';
import {
  E2E_DATABASE_URL,
  E2E_DIGEST,
  E2E_DIGEST_ENTRIES,
  E2E_EMPTY_USER,
  E2E_FAVORITES,
  E2E_FOUNDED_COLUMN,
  E2E_REPO_HISTORY,
  E2E_FOUNDED_DIGEST_ENTRIES,
  E2E_GITHUB_ACCOUNT,
  E2E_STAR_SNAPSHOTS,
  E2E_TODAY_COLUMN,
  E2E_TODAY_DIGEST_ENTRIES,
  E2E_USER,
  e2eDigestDay,
} from './constants';

// E2E専用DBを用意し、決定的なシードデータを流し込む（Issue #16 論点3）。
// 開発用DBとは別のデータベースを使うため、何度流しても開発中のデータを壊さない。

function migrate(): void {
  // db push は禁止（CLAUDE.md 不変条件4）。マイグレーション履歴をそのまま適用する。
  // DBが存在しない場合は prisma migrate deploy が作成する
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, DIRECT_URL: E2E_DATABASE_URL },
  });
}

async function seed(): Promise<void> {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  try {
    await prisma.user.upsert({
      where: { id: E2E_USER.id },
      create: { id: E2E_USER.id, name: E2E_USER.name, email: E2E_USER.email },
      update: { name: E2E_USER.name, email: E2E_USER.email },
    });

    // 購読面（Issue #42）の星取帳は Account.providerAccountId からloginを解決するため、
    // GitHubプロバイダのAccount行が必須（実運用ではAuth.jsのadapterが初回ログイン時に作る行）
    await prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: 'github',
          providerAccountId: E2E_GITHUB_ACCOUNT.providerAccountId,
        },
      },
      create: {
        userId: E2E_USER.id,
        type: 'oauth',
        provider: 'github',
        providerAccountId: E2E_GITHUB_ACCOUNT.providerAccountId,
      },
      update: { userId: E2E_USER.id },
    });

    // 前回実行の残骸を消してから入れ直す。件数を数えるアサーションを成立させるため
    await prisma.favoriteRepo.deleteMany({ where: { userId: E2E_USER.id } });
    await prisma.favoriteRepo.createMany({
      data: E2E_FAVORITES.map(({ owner, name }) => ({
        userId: E2E_USER.id,
        owner,
        name,
        fullName: `${owner}/${name}`,
        // next/imageの最適化経由で外部へ画像を取りに行かせない
        avatarUrl: null,
      })),
    });

    await prisma.dailyDigest.deleteMany({ where: { userId: E2E_USER.id } });

    // 旧形式（contentのみ）: 朝刊化以前の行の表示互換を検証する
    const digestDate = new Date(`${E2E_DIGEST.date}T00:00:00Z`);
    await prisma.dailyDigest.create({
      data: {
        cacheKey: dailyDigestKey(digestDate, E2E_USER.id),
        userId: E2E_USER.id,
        date: digestDate,
        content: E2E_DIGEST.content,
        model: 'e2e-seed',
      },
    });

    // 朝刊形式（entries）: 合本行の総括・目次・発行朝の日付を検証する
    const entriesDate = new Date(`${E2E_DIGEST_ENTRIES.date}T00:00:00Z`);
    await prisma.dailyDigest.create({
      data: {
        cacheKey: dailyDigestKey(entriesDate, E2E_USER.id),
        userId: E2E_USER.id,
        date: entriesDate,
        entries: E2E_DIGEST_ENTRIES.entries,
      },
    });

    // 創刊後の号（帰属 2026-08-01 = 発行朝 8/2 = 創刊日 = 第一号）。
    // 縮刷版の「第N号」合本行と「創刊前の保存記録」区分の境界を検証する（Issue #67）
    const foundedDate = new Date(`${E2E_FOUNDED_DIGEST_ENTRIES.date}T00:00:00Z`);
    await prisma.dailyDigest.create({
      data: {
        cacheKey: dailyDigestKey(foundedDate, E2E_USER.id),
        userId: E2E_USER.id,
        date: foundedDate,
        entries: E2E_FOUNDED_DIGEST_ENTRIES.entries,
      },
    });

    // 当日の朝刊（紙面の一面・二番手を検証する。Issue #31）。
    // 当日窓に加えて翌日窓もシードし、セットアップとテスト実行の間に
    // 21:00 UTC境界を跨いでも一面が休載へ落ちない決定的な状態にする
    for (const dayOffset of [0, 1]) {
      const day = e2eDigestDay(dayOffset);
      const date = new Date(`${day}T00:00:00Z`);
      await prisma.dailyDigest.create({
        data: {
          cacheKey: dailyDigestKey(date, E2E_USER.id),
          userId: E2E_USER.id,
          date,
          entries: E2E_TODAY_DIGEST_ENTRIES,
        },
      });
    }

    // 観測手記（Issue #59）。ユーザーに紐づかないので日付ごとに1本。
    // 当日窓と翌日窓の2日分を入れるのは朝刊シードと同じ理由（21:00 UTC境界を跨いでも
    // 一面の手記が休載へ落ちないようにする）。過去号の1本は縮刷版の畳んだ組みを検証する
    await prisma.dailyColumn.deleteMany({});
    for (const dayOffset of [0, 1]) {
      const day = e2eDigestDay(dayOffset);
      const date = new Date(`${day}T00:00:00Z`);
      await prisma.dailyColumn.create({
        data: {
          cacheKey: dailyColumnKey(date),
          date,
          content: E2E_TODAY_COLUMN,
          promptVersion: 1,
          model: 'e2e-seed',
        },
      });
    }
    const foundedColumnDate = new Date(`${E2E_FOUNDED_COLUMN.date}T00:00:00Z`);
    await prisma.dailyColumn.create({
      data: {
        cacheKey: dailyColumnKey(foundedColumnDate),
        date: foundedColumnDate,
        content: E2E_FOUNDED_COLUMN.content,
        promptVersion: 1,
        model: 'e2e-seed',
      },
    });

    // 連載「依存の系譜」（Issue #60）。1本だけシードする理由は E2E_REPO_HISTORY 参照。
    // createdAt は既定の now() = シード時刻。シード時刻は常に「現在の紙面期間」の内側なので
    // （期間は直近21:00Zから24時間）、新作優先の判定でもこの1本が選ばれる
    await prisma.repoHistory.deleteMany({});
    const [historyOwner, historyRepo] = E2E_REPO_HISTORY.fullName.split('/');
    await prisma.repoHistory.create({
      data: {
        cacheKey: repoHistoryKey(historyOwner, historyRepo),
        fullName: E2E_REPO_HISTORY.fullName,
        title: E2E_REPO_HISTORY.title,
        content: E2E_REPO_HISTORY.content,
        promptVersion: 1,
        model: 'e2e-seed',
      },
    });

    // 購読ゼロの読者（Issue #65 の御購読の御案内）。観測域も号も持たせない。
    // 前回実行の残骸を消すのは、購読が1件でも残ると一面が休載へ倒れて検証が回らないため
    await prisma.user.upsert({
      where: { id: E2E_EMPTY_USER.id },
      create: { id: E2E_EMPTY_USER.id, name: E2E_EMPTY_USER.name, email: E2E_EMPTY_USER.email },
      update: { name: E2E_EMPTY_USER.name, email: E2E_EMPTY_USER.email },
    });
    await prisma.favoriteRepo.deleteMany({ where: { userId: E2E_EMPTY_USER.id } });
    await prisma.dailyDigest.deleteMany({ where: { userId: E2E_EMPTY_USER.id } });

    // 相場欄の前日比（Issue #40）。実運用ではcronだけが書く表なので、E2Eでは
    // 「採取済みの数日ぶん」をここで作る（前日比・欠測を挟む直近観測比・履歴なしの三態）
    await prisma.repoStarSnapshot.deleteMany({
      where: { fullName: { in: E2E_STAR_SNAPSHOTS.map((snapshot) => snapshot.fullName) } },
    });
    await prisma.repoStarSnapshot.createMany({
      data: E2E_STAR_SNAPSHOTS.map(({ fullName, dayOffset, stars }) => ({
        fullName,
        stars,
        date: new Date(`${e2eDigestDay(dayOffset)}T00:00:00Z`),
      })),
    });
  } finally {
    await prisma.$disconnect();
  }
}

export default async function globalSetup(): Promise<void> {
  migrate();
  await seed();
}
