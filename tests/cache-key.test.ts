import { describe, expect, it } from 'vitest';
import {
  dailyColumnKey,
  dailyDigestKey,
  releaseSummaryKey,
  repoHistoryKey,
} from '@/lib/github/cache-key';

describe('releaseSummaryKey', () => {
  it('owner/repo は小文字に正規化される', () => {
    expect(releaseSummaryKey('Vercel', 'Next.js', 'v15.0.0')).toBe('vercel/next.js@v15.0.0');
  });

  it('tagName の大文字小文字は保持する（GitHub上のタグは大文字小文字を区別するため）', () => {
    expect(releaseSummaryKey('a', 'b', 'V1.0-RC1')).toBe('a/b@V1.0-RC1');
  });

  it('前後の空白を除去する', () => {
    expect(releaseSummaryKey(' a ', ' b ', ' v1 ')).toBe('a/b@v1');
  });
});

describe('dailyDigestKey', () => {
  it('UTC日付でキーを生成する', () => {
    const d = new Date(Date.UTC(2026, 6, 19));
    expect(dailyDigestKey(d, 'user_123')).toBe('digest:2026-07-19:user_123');
  });
});

describe('dailyColumnKey', () => {
  it('UTC日付でキーを生成する（userIdを含まない＝1日1本のグローバルキー）', () => {
    const d = new Date(Date.UTC(2026, 6, 19));
    expect(dailyColumnKey(d)).toBe('column:2026-07-19');
  });

  it('同じUTC日なら窓終端（21:00Z）でも0時でも同じキーになる', () => {
    // cronは窓終端（D 21:00 UTC）を、紙面は帰属日の0時UTCを渡す。両者は同じ号を指す
    expect(dailyColumnKey(new Date('2026-07-19T21:00:00.000Z'))).toBe(
      dailyColumnKey(new Date('2026-07-19T00:00:00.000Z'))
    );
  });
});

describe('repoHistoryKey', () => {
  it('owner/repo は小文字に正規化される（tagNameを含まない＝1リポジトリ1回のキー）', () => {
    expect(repoHistoryKey('ExpressJS', 'Express')).toBe('history:expressjs/express');
  });

  it('前後の空白を除去する', () => {
    expect(repoHistoryKey(' vercel ', ' next.js ')).toBe('history:vercel/next.js');
  });
});
