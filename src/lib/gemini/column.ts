import { z } from 'zod';
import type { GenerationValidation } from '@/lib/gemini/client';
import { looksLikeJson, stripCodeFence } from '@/lib/gemini/structured';

// 観測手記（Issue #59）の構造化出力の契約とパース。純粋関数のみ。
// リリース要約（structured.ts）と対になるが、**縮退保存をしない**点だけ判断が逆になっている（下記）。

/**
 * プロンプト世代。リリース要約の世代（RELEASE_SUMMARY_PROMPT_VERSION）とは**独立**に進める。
 * 1 = 初版（2段落・約400字の常体随筆。捏造ガード・一般論/注釈語/呼びかけの禁止）
 */
export const DAILY_COLUMN_PROMPT_VERSION = 1;

/** 段落数。プロンプト・responseSchema・Zod検証で同じ値を使う（モックの組みが2段落） */
export const COLUMN_PARAGRAPH_COUNT = 2;

/**
 * 総字数の目安。**Zodでは検証しない** —— 430字の随筆でリトライ枠を焼くのは割に合わない
 * （分野看板の許可リスト外を検証失敗にせずnullへ縮退させたのと同じ判断）。
 * 字数はサンプラ（scripts/sample-daily-column.mts）の機械チェックで見る。
 */
export const COLUMN_CHARS_MIN = 350;
export const COLUMN_CHARS_MAX = 450;

/** 素材の件数上限。プロンプト入力を銘柄数に対して有界にする */
export const COLUMN_MATERIAL_LIMIT = 12;

/** 素材の総字数上限。件数上限をすり抜ける長文要約に対する二枚目の帯 */
export const COLUMN_MATERIAL_MAX_CHARS = 6000;

/** 反復回避のためにプロンプトへ渡す近日の手記の数（キャッシュ済み行の読み取りのみ） */
export const COLUMN_RECENT_LIMIT = 2;

/**
 * Gemini の generationConfig.responseSchema（REST v1beta の Schema 型は大文字表記）。
 * 段落数をモデル側にも強制することで「2段落」を願望でなく契約にする。
 */
export const dailyColumnResponseSchema = {
  type: 'OBJECT',
  properties: {
    paragraphs: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      minItems: COLUMN_PARAGRAPH_COUNT,
      maxItems: COLUMN_PARAGRAPH_COUNT,
    },
  },
  required: ['paragraphs'],
  propertyOrdering: ['paragraphs'],
} as const;

export const structuredDailyColumnSchema = z.object({
  paragraphs: z.array(z.string().trim().min(1).max(400)).length(COLUMN_PARAGRAPH_COUNT),
});

export type StructuredDailyColumn = z.infer<typeof structuredDailyColumnSchema>;

/** 段落を DailyColumn.content の形（改行区切りの1本のテキスト）へ組み立てる */
export function composeColumnText(paragraphs: readonly string[]): string {
  return paragraphs
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .join('\n');
}

/**
 * モデル出力を手記として検証する。
 *
 * **全ての失敗分岐で `fallbackText: null` を返す** ＝ 縮退保存をしない。
 * リリース要約は「構造は崩れても要点テキストは使える」ため縮退保存するが、手記は違う:
 * 救える断片に当たるものが無く、形の崩れた散文をTTL無しのキャッシュへ焼き付けると
 * 修復経路の無いまま一面に載り続ける。書かずに休載へ倒し、翌日のバックフィルに委ねるほうが
 * 「空白は隠さず報じる」に沿う（この設計により、全滅時は GeminiAPIError が投げられる）。
 */
export function parseStructuredDailyColumn(
  raw: string
): GenerationValidation<StructuredDailyColumn> {
  const text = stripCodeFence(raw);
  if (text === '' || !looksLikeJson(text)) return { ok: false, fallbackText: null };

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, fallbackText: null };
  }

  const structured = structuredDailyColumnSchema.safeParse(json);
  return structured.success
    ? { ok: true, value: structured.data }
    : { ok: false, fallbackText: null };
}
