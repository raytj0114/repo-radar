/**
 * AIキャッシュのキー生成。ここを唯一の生成箇所とし、直書きを禁止する。
 * 形式を変える場合は既存キャッシュとの互換に注意（docs/ARCHITECTURE.md 参照）。
 */

export function releaseSummaryKey(owner: string, repo: string, tagName: string): string {
  return `${normalize(owner)}/${normalize(repo)}@${tagName.trim()}`;
}

export function dailyDigestKey(date: Date, userId: string): string {
  return `digest:${utcDay(date)}:${userId}`;
}

/**
 * 観測手記（Issue #59）。**userIdを含まない**グローバルなキー ＝ 1日1本の担保そのもの。
 * 素材は全ユーザー横断のお気に入りの和なので、読者ごとには作らない（不変条件2）。
 * 引数が Date なのは dailyDigestKey と揃えるため（呼び出し側は窓終端 or 帰属日の0時UTCを渡す）。
 */
export function dailyColumnKey(date: Date): string {
  return `column:${utcDay(date)}`;
}

/**
 * 依存の系譜（Issue #60）。1リポジトリ1回・永久キャッシュの担保そのもの。
 * tagName を含まない ＝ 来歴はリリース単位でなくリポジトリ単位のコンテンツ（不変条件2）
 */
export function repoHistoryKey(owner: string, repo: string): string {
  return `history:${normalize(owner)}/${normalize(repo)}`;
}

/** キーに刻むUTCカレンダー日（YYYY-MM-DD）。日付境界は収集窓（21:00 UTC）の終端で決まる */
function utcDay(date: Date): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalize(segment: string): string {
  return segment.trim().toLowerCase();
}
