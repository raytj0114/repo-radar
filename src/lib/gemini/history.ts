import { z } from 'zod';
import type { GenerationValidation } from '@/lib/gemini/client';
import { looksLikeJson, stripCodeFence } from '@/lib/gemini/structured';

// 依存の系譜（Issue #60）の構造化出力の契約とパース。純粋関数のみ。
// 観測手記（column.ts）と同じ骨格で、こちらも**縮退保存をしない**（下記）。

/**
 * プロンプト世代。リリース要約・観測手記の世代とは**独立**に進める。
 * 1 = 初版（題+3段落・約500字）。本番未投入のままプレビュー実生成の編集長裁定で改稿
 * 2 = 第2版（題+2段落・約300字=モックの寸法。後半は年表の読み・バージョン列挙の禁止）
 * 3 = 第3版（別セッションレビューの回収: 年表の取得上限を明示し最古行を誕生と読ませない）
 */
export const REPO_HISTORY_PROMPT_VERSION = 3;

/**
 * 段落数。プロンプト・responseSchema・Zod検証で同じ値を使う。
 * モック02の連載と同じ2段落（前半=来歴の弧・後半=年表の読み）。初版は3段落・450〜650字で
 * 実装したが、プレビュー実生成で編集長裁定「量がやたら多い・目録的」——枠を広げた分だけ
 * モデルがバージョン列挙で埋めることが分かり、モックの寸法へ戻した（プロンプト第2版）。
 */
export const HISTORY_PARAGRAPH_COUNT = 2;

/**
 * 総字数の目安。**Zodでは検証しない** —— 数百字の読み物でリトライ枠を焼くのは割に合わない
 * （観測手記と同じ判断）。字数はサンプラ（scripts/sample-repo-history.mts）の機械チェックで見る。
 */
export const HISTORY_CHARS_MIN = 200;
export const HISTORY_CHARS_MAX = 400;

/** 題の目標字数。**プロンプトとサンプラだけが使う**（Zodでは検証しない。下記） */
export const HISTORY_TITLE_MAX_CHARS = 40;

/**
 * 題のZod上限。目標（40字）より大きく取るのは、リポジトリ名は最長100字ありうるため——
 * 「〈製品名〉——〈読みの主題〉」の型と厳しい上限を両立させると、長名の銘柄で全試行が
 * 構造的にfailし、degraded→輪番がその銘柄で**決定論的に永久停止**する（別セッションレビューの指摘）。
 * ここは「題が本文化していない」ことだけを守る緩いガードに留める。
 */
export const HISTORY_TITLE_HARD_MAX_CHARS = 120;

/**
 * Gemini の generationConfig.responseSchema（REST v1beta の Schema 型は大文字表記）。
 * 段落数をモデル側にも強制することで「3段落」を願望でなく契約にする。
 */
export const repoHistoryResponseSchema = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    paragraphs: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      minItems: HISTORY_PARAGRAPH_COUNT,
      maxItems: HISTORY_PARAGRAPH_COUNT,
    },
  },
  required: ['title', 'paragraphs'],
  propertyOrdering: ['title', 'paragraphs'],
} as const;

export const structuredRepoHistorySchema = z.object({
  title: z.string().trim().min(1).max(HISTORY_TITLE_HARD_MAX_CHARS),
  paragraphs: z.array(z.string().trim().min(1).max(400)).length(HISTORY_PARAGRAPH_COUNT),
});

export type StructuredRepoHistory = z.infer<typeof structuredRepoHistorySchema>;

/** 段落を RepoHistory.content の形（改行区切りの1本のテキスト）へ組み立てる */
export function composeHistoryText(paragraphs: readonly string[]): string {
  return paragraphs
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .join('\n');
}

/**
 * モデル出力を来歴として検証する。
 *
 * **全ての失敗分岐で `fallbackText: null` を返す** ＝ 縮退保存をしない（観測手記と同じ判断）。
 * 来歴は永久キャッシュかつ再生成経路の無い一回きりの執筆なので、形の崩れた散文を
 * 焼き付けると修復経路の無いまま連載欄と深夜便に載り続ける。書かずに翌日の輪番へ
 * 回すほうが「空白は隠さず報じる」に沿う（全滅時は GeminiAPIError が投げられる）。
 */
export function parseStructuredRepoHistory(
  raw: string
): GenerationValidation<StructuredRepoHistory> {
  const text = stripCodeFence(raw);
  if (text === '' || !looksLikeJson(text)) return { ok: false, fallbackText: null };

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, fallbackText: null };
  }

  const structured = structuredRepoHistorySchema.safeParse(json);
  return structured.success
    ? { ok: true, value: structured.data }
    : { ok: false, fallbackText: null };
}
