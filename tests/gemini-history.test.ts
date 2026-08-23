import { describe, expect, it } from 'vitest';
import {
  HISTORY_PARAGRAPH_COUNT,
  HISTORY_TITLE_HARD_MAX_CHARS,
  HISTORY_TITLE_MAX_CHARS,
  REPO_HISTORY_PROMPT_VERSION,
  composeHistoryText,
  parseStructuredRepoHistory,
} from '@/lib/gemini/history';

const title = 'express——十年の静止、その後';
const paragraphs = ['一段落目である。来歴の弧を書く。', '二段落目である。年表の読みで結ぶ。'];
const valid = JSON.stringify({ title, paragraphs });

describe('REPO_HISTORY_PROMPT_VERSION', () => {
  it('世代は3（1=初版、2=モック寸法へ改稿、3=年表打ち切りの断り。本番投入は第3版から）', () => {
    // 世代交代を「意図的な変更」に留めるための固定。上げるときはこの行も一緒に直す
    expect(REPO_HISTORY_PROMPT_VERSION).toBe(3);
  });
});

describe('composeHistoryText', () => {
  it('段落を改行で連結する（columnParagraphs で分解できる保存契約）', () => {
    expect(composeHistoryText(paragraphs)).toBe(paragraphs.join('\n'));
  });

  it('前後の空白と空段落を落とす', () => {
    expect(composeHistoryText(['  甲である。 ', '', '   ', '乙である。'])).toBe(
      '甲である。\n乙である。'
    );
  });
});

describe('parseStructuredRepoHistory', () => {
  it(`題+${HISTORY_PARAGRAPH_COUNT}段落のJSONを受理する`, () => {
    const result = parseStructuredRepoHistory(valid);
    expect(result).toEqual({ ok: true, value: { title, paragraphs } });
  });

  it('コードフェンスで包まれていても読める', () => {
    const result = parseStructuredRepoHistory(`\`\`\`json\n${valid}\n\`\`\``);
    expect(result.ok).toBe(true);
  });

  it('段落数が違う出力は受理しない', () => {
    expect(
      parseStructuredRepoHistory(JSON.stringify({ title, paragraphs: paragraphs.slice(0, 1) }))
    ).toEqual({ ok: false, fallbackText: null });
    expect(
      parseStructuredRepoHistory(
        JSON.stringify({ title, paragraphs: [...paragraphs, '三段落目である。'] })
      )
    ).toEqual({ ok: false, fallbackText: null });
  });

  it('題が無い・本文化した出力は受理しない', () => {
    expect(parseStructuredRepoHistory(JSON.stringify({ paragraphs }))).toEqual({
      ok: false,
      fallbackText: null,
    });
    expect(
      parseStructuredRepoHistory(
        JSON.stringify({ title: 'あ'.repeat(HISTORY_TITLE_HARD_MAX_CHARS + 1), paragraphs })
      )
    ).toEqual({ ok: false, fallbackText: null });
  });

  it('題は目標（40字）を超えても本文化していなければ受理する（長名銘柄で輪番を決定論停止させない）', () => {
    // リポジトリ名は最長100字。「〈製品名〉——〈読みの主題〉」の型と厳しいZod上限を両立させると
    // 長名の銘柄で全試行が構造的にfailする（別セッションレビューの指摘）。Zodは本文化ガードのみ
    const long = 'observability-dashboard-toolkit——計器盤の若い歳月'; // 41字（E2Eシードと同型）
    expect([...long].length).toBeGreaterThan(HISTORY_TITLE_MAX_CHARS);
    expect(parseStructuredRepoHistory(JSON.stringify({ title: long, paragraphs })).ok).toBe(true);
  });

  // 来歴は縮退保存しない（観測手記と同じ判断）。永久キャッシュ+再生成経路なしの一回きりの
  // 執筆なので、形の崩れた散文を焼き付けると連載欄と深夜便に載り続ける。翌日の輪番へ倒す
  it.each([
    ['空文字', ''],
    ['素のテキスト', 'これは来歴のように読めるが JSON ではない。'],
    ['壊れたJSON', '{"title": "x", "paragraphs": ['],
    ['別の形のJSON', JSON.stringify({ content: '一段落だけの文字列。' })],
  ])('%s は縮退テキストを返さない（fallbackText は常に null）', (_label, raw) => {
    expect(parseStructuredRepoHistory(raw)).toEqual({ ok: false, fallbackText: null });
  });
});
