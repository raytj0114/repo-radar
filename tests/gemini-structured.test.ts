import { describe, expect, it } from 'vitest';
import {
  composeSummaryText,
  parseStructuredReleaseSummary,
  releaseSummaryResponseSchema,
  RELEASE_SECTIONS,
  RELEASE_SUMMARY_PROMPT_VERSION,
  SECTION_NONE,
  SUMMARY_LINE_COUNT,
} from '@/lib/gemini/structured';

const VALID = {
  headline: 'Turbopack既定化',
  lede: 'ビルドの既定がTurbopackに切り替わった。',
  lines: ['Turbopackが既定に', 'PPRが安定版に', '画像最適化のメモリを削減'],
  hasBreaking: true,
  section: 'フレームワーク',
};

describe('composeSummaryText', () => {
  it('各行に「・」を補って改行で連結する', () => {
    expect(composeSummaryText(['a', 'b', 'c'])).toBe('・a\n・b\n・c');
  });

  it('すでに「・」がある行には重ねない', () => {
    expect(composeSummaryText(['・a', 'b'])).toBe('・a\n・b');
  });

  it('空行・空白のみの行は落とす', () => {
    expect(composeSummaryText(['a', '  ', '', ' b '])).toBe('・a\n・b');
  });
});

describe('parseStructuredReleaseSummary', () => {
  it('スキーマ通りのJSONを構造化結果として返す', () => {
    const result = parseStructuredReleaseSummary(JSON.stringify(VALID));
    expect(result).toEqual({ ok: true, value: VALID });
  });

  it('コードフェンスで包まれていても読める', () => {
    const result = parseStructuredReleaseSummary('```json\n' + JSON.stringify(VALID) + '\n```');
    expect(result.ok).toBe(true);
  });

  it('各値の前後の空白は落とす', () => {
    const result = parseStructuredReleaseSummary(
      JSON.stringify({ ...VALID, headline: '  見出し  ', lines: [' a ', 'b', 'c'] })
    );
    expect(result).toEqual({
      ok: true,
      value: { ...VALID, headline: '見出し', lines: ['a', 'b', 'c'] },
    });
  });

  it(`要点が${SUMMARY_LINE_COUNT}行でなければ構造化は失敗し、テキストへ縮退する`, () => {
    const result = parseStructuredReleaseSummary(JSON.stringify({ ...VALID, lines: ['a', 'b'] }));
    expect(result).toEqual({ ok: false, fallbackText: '・a\n・b' });
  });

  it('hasBreakingが欠けていてもlinesが取れればテキストへ縮退する', () => {
    const result = parseStructuredReleaseSummary(
      JSON.stringify({ headline: '見出し', lede: '前文', lines: ['a', 'b', 'c'] })
    );
    expect(result).toEqual({ ok: false, fallbackText: '・a\n・b\n・c' });
  });

  it('JSONとして読めない素のテキストはそのまま縮退テキストにする', () => {
    const result = parseStructuredReleaseSummary('・要約1\n・要約2\n・要約3');
    expect(result).toEqual({ ok: false, fallbackText: '・要約1\n・要約2\n・要約3' });
  });

  it('壊れたJSONは救えないのでリトライ対象にする', () => {
    const result = parseStructuredReleaseSummary('{"headline": "見出し", "lines": [');
    expect(result).toEqual({ ok: false, fallbackText: null });
  });

  it('空文字はリトライ対象にする', () => {
    expect(parseStructuredReleaseSummary('   ')).toEqual({ ok: false, fallbackText: null });
  });

  it('linesが空配列なら保存できるテキストが無いのでリトライ対象にする', () => {
    const result = parseStructuredReleaseSummary(JSON.stringify({ ...VALID, lines: [] }));
    expect(result).toEqual({ ok: false, fallbackText: null });
  });

  it('section が許可リスト内ならそのまま通す', () => {
    for (const section of RELEASE_SECTIONS) {
      const result = parseStructuredReleaseSummary(JSON.stringify({ ...VALID, section }));
      expect(result).toEqual({ ok: true, value: { ...VALID, section } });
    }
  });

  it(`section が「${SECTION_NONE}」なら null に縮退する（看板を捏造しない）`, () => {
    const result = parseStructuredReleaseSummary(
      JSON.stringify({ ...VALID, section: SECTION_NONE })
    );
    expect(result).toEqual({ ok: true, value: { ...VALID, section: null } });
  });

  it('section が許可リスト外でも検証失敗にせず null に縮退する（リトライ枠を消費しない）', () => {
    const result = parseStructuredReleaseSummary(
      JSON.stringify({ ...VALID, section: 'ブロックチェーン' })
    );
    expect(result).toEqual({ ok: true, value: { ...VALID, section: null } });
  });

  it('section が欠けていても検証失敗にせず null に縮退する', () => {
    const { section: _section, ...withoutSection } = VALID;
    const result = parseStructuredReleaseSummary(JSON.stringify(withoutSection));
    expect(result).toEqual({ ok: true, value: { ...VALID, section: null } });
  });
});

describe('releaseSummaryResponseSchema', () => {
  it('5項目すべてを必須にし、要点の行数をプロンプトと揃える', () => {
    expect(releaseSummaryResponseSchema.required).toEqual([
      'headline',
      'lede',
      'lines',
      'hasBreaking',
      'section',
    ]);
    expect(releaseSummaryResponseSchema.properties.lines.minItems).toBe(SUMMARY_LINE_COUNT);
    expect(releaseSummaryResponseSchema.properties.lines.maxItems).toBe(SUMMARY_LINE_COUNT);
  });

  it('section は許可リスト+「その他」のenum制約でモデル側にも強制する', () => {
    expect(releaseSummaryResponseSchema.properties.section.enum).toEqual([
      ...RELEASE_SECTIONS,
      SECTION_NONE,
    ]);
  });

  it('プロンプト世代は第4版（書き起こし規則・近号文脈・分野看板）。世代交代はこのテストの更新を伴う意図的な変更にする', () => {
    expect(RELEASE_SUMMARY_PROMPT_VERSION).toBe(4);
  });
});
