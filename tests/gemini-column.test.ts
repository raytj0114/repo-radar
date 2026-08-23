import { describe, expect, it } from 'vitest';
import {
  COLUMN_PARAGRAPH_COUNT,
  DAILY_COLUMN_PROMPT_VERSION,
  composeColumnText,
  parseStructuredDailyColumn,
} from '@/lib/gemini/column';

const paragraphs = ['一段落目である。二文目もある。', '二段落目である。ここで結ぶ。'];
const valid = JSON.stringify({ paragraphs });

describe('DAILY_COLUMN_PROMPT_VERSION', () => {
  it('世代は1（リリース要約の世代とは独立に進める）', () => {
    // 世代交代を「意図的な変更」に留めるための固定。上げるときはこの行も一緒に直す
    expect(DAILY_COLUMN_PROMPT_VERSION).toBe(1);
  });
});

describe('composeColumnText', () => {
  it('段落を改行で連結する', () => {
    expect(composeColumnText(paragraphs)).toBe(`${paragraphs[0]}\n${paragraphs[1]}`);
  });

  it('前後の空白と空段落を落とす', () => {
    expect(composeColumnText(['  甲である。 ', '', '   ', '乙である。'])).toBe(
      '甲である。\n乙である。'
    );
  });
});

describe('parseStructuredDailyColumn', () => {
  it(`${COLUMN_PARAGRAPH_COUNT}段落のJSONを受理する`, () => {
    const result = parseStructuredDailyColumn(valid);
    expect(result).toEqual({ ok: true, value: { paragraphs } });
  });

  it('コードフェンスで包まれていても読める', () => {
    const result = parseStructuredDailyColumn(`\`\`\`json\n${valid}\n\`\`\``);
    expect(result.ok).toBe(true);
  });

  it('段落数が足りない出力は受理しない', () => {
    expect(parseStructuredDailyColumn(JSON.stringify({ paragraphs: [paragraphs[0]] }))).toEqual({
      ok: false,
      fallbackText: null,
    });
  });

  it('段落数が多い出力も受理しない', () => {
    expect(
      parseStructuredDailyColumn(
        JSON.stringify({ paragraphs: [...paragraphs, '三段落目である。'] })
      )
    ).toEqual({ ok: false, fallbackText: null });
  });

  // 手記は縮退保存しない（リリース要約と逆の判断）。形の崩れた散文をTTL無しのキャッシュへ
  // 焼き付けると修復経路の無いまま一面に載り続けるため、書かずに休載へ倒す
  it.each([
    ['空文字', ''],
    ['素のテキスト', 'これは随筆のように読めるが JSON ではない。'],
    ['壊れたJSON', '{"paragraphs": ['],
    ['別の形のJSON', JSON.stringify({ content: '一段落だけの文字列。' })],
  ])('%s は縮退テキストを返さない（fallbackText は常に null）', (_label, raw) => {
    expect(parseStructuredDailyColumn(raw)).toEqual({ ok: false, fallbackText: null });
  });
});
