/**
 * リリース要約プロンプトの実生成サンプラ（開発用ツール。アプリからは参照しない）。
 *
 * プロンプトを調整するときの標準検証法: 実装と同一経路
 * （buildReleaseSummaryPrompt → generateStructured → parseStructuredReleaseSummary）で
 * 毛色の違う実リリースを生成し、文体契約を機械チェック+目視で確かめる。
 * DBには一切書かない（キャッシュを汚さない）。PR #52 のマージ前検証で使った方式の定着。
 *
 * 第4版（Issue #58）から連鎖生成: リポジトリごとに直近リリースを古い順に生成し、
 * 先に生成した見出しを「近号の文脈」として次の生成へ渡す ＝ 実経路の recentHeadlines を
 * 実生成の見出しスタイルで再現する。目視の主眼は文脈が最も乗る最新リリース。
 *
 * 実行: プロジェクトルートで
 *   npx -y tsx scripts/sample-release-summary.mts
 *   npx -y tsx scripts/sample-release-summary.mts --model=gemini-3.6-flash
 *   npx -y tsx scripts/sample-release-summary.mts --model=claude:claude-opus-5
 * コスト: 1巡 = リポジトリ数 × 各3リリース（リトライ枠は実装と同じ）
 * `--model=claude:...` はベンチ専用アダプタ（本番経路はGeminiのみ）。ANTHROPIC_API_KEY が要る
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// .env.local を process.env へ（env.ts の検証より先に読み込む）
for (const rawLine of readFileSync(resolve(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
  const line = rawLine.trim();
  if (line === '' || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq <= 0) continue;
  const key = line.slice(0, eq).trim();
  let value = line.slice(eq + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  if (!(key in process.env)) process.env[key] = value;
}

// env を要求するモジュールは .env.local 読み込み後に動的import
const { env } = await import(new URL('../src/lib/env.ts', import.meta.url).href);
const { buildReleaseSummaryPrompt } = await import(
  new URL('../src/lib/gemini/prompts.ts', import.meta.url).href
);
const { generateStructured } = await import(
  new URL('../src/lib/gemini/client.ts', import.meta.url).href
);
const {
  parseStructuredReleaseSummary,
  releaseSummaryResponseSchema,
  RELEASE_SECTIONS,
  SECTION_NONE,
  SUMMARY_LINE_COUNT,
} = await import(new URL('../src/lib/gemini/structured.ts', import.meta.url).href);

type Sample = { owner: string; repo: string; note: string };

// 毛色の違う4本: 大型フレームワーク / モノレポ系（コード記法が多い） /
// 修正のみのパッチ / 古参・本文が短い傾向
const SAMPLES: Sample[] = [
  { owner: 'vercel', repo: 'next.js', note: 'フレームワークの大型リリース' },
  { owner: 'prisma', repo: 'prisma', note: 'モノレポ系・コード記法が多い' },
  { owner: 'vitest-dev', repo: 'vitest', note: '修正のみのパッチが多い' },
  { owner: 'expressjs', repo: 'express', note: '古参・本文が短い傾向' },
];

/** 1リポジトリあたりの連鎖数。実経路の take:3 と同じ深さの文脈が最新リリースに乗る */
const CHAIN_LENGTH = 3;

/** プロンプトの禁止列挙と揃えた定型書き出し（prompts.ts と同語） */
const BANNED_LEDE_OPENINGS = ['今回のリリースでは', '本リリースでは', 'このリリースでは'];

// --model=<geminiモデルID> | --model=claude:<claudeモデルID>
const modelArg = process.argv.find((arg) => arg.startsWith('--model='))?.slice('--model='.length);
const claudeModel = modelArg?.startsWith('claude:') ? modelArg.slice('claude:'.length) : null;
const geminiModels = modelArg && !claudeModel ? [modelArg] : undefined;

type ReleaseSample = { tagName: string; name: string | null; body: string };

/** 直近リリース（draft除外・公開日あり）を古い順で返す。連鎖生成の入力 */
async function fetchRecentReleases(owner: string, repo: string): Promise<ReleaseSample[]> {
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/releases?per_page=${CHAIN_LENGTH * 2}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${env.GITHUB_API_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    }
  );
  if (!res.ok) throw new Error(`GitHub ${owner}/${repo}: ${res.status}`);
  const json = (await res.json()) as {
    tag_name: string;
    name: string | null;
    body: string | null;
    draft: boolean;
    published_at: string | null;
  }[];
  return json
    .filter((release) => !release.draft && release.published_at !== null)
    .slice(0, CHAIN_LENGTH)
    .reverse()
    .map((release) => ({
      tagName: release.tag_name,
      name: release.name,
      body: release.body ?? '',
    }));
}

/**
 * ベンチ専用のClaudeアダプタ。プロンプト・パース・機械チェックはGemini経路と完全に同条件で、
 * HTTP呼び出しだけを差し替える。フォールバックは使わない（比較の計測を濁さない）。
 */
async function generateWithClaude(
  prompt: string,
  model: string
): Promise<{ data: unknown; text: string; model: string; usageNote: string }> {
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error(
      'ANTHROPIC_API_KEY が未設定です。.env.local に設定してから --model=claude:... を使ってください'
    );
  }
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

  // 契約は releaseSummaryResponseSchema と同内容（JSON Schema方言だけ合わせる）。
  // 行数の minItems/maxItems は構造化出力が未対応のためプロンプト文とZod検証に委ねる
  const response = await client.messages.create({
    model,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
    output_config: {
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: {
            headline: { type: 'string' },
            lede: { type: 'string' },
            lines: { type: 'array', items: { type: 'string' } },
            hasBreaking: { type: 'boolean' },
            section: { type: 'string', enum: [...RELEASE_SECTIONS, SECTION_NONE] },
          },
          required: ['headline', 'lede', 'lines', 'hasBreaking', 'section'],
          additionalProperties: false,
        },
      },
    },
  } as Parameters<typeof client.messages.create>[0]);

  if (response.stop_reason === 'refusal') {
    return { data: null, text: '', model: response.model, usageNote: 'refusal' };
  }
  const text = response.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
  const validated = parseStructuredReleaseSummary(text);
  return {
    data: validated.ok ? validated.value : null,
    text,
    model: response.model,
    usageNote: `in=${response.usage.input_tokens}tok out=${response.usage.output_tokens}tok`,
  };
}

function check(label: string, ok: boolean): string {
  return `  [${ok ? 'OK' : 'NG'}] ${label}`;
}

/** 無料枠のRPM上限（2.5-flashは10/分）を踏んでフォールバックに落ちないための生成間隔 */
const PACING_MS = 6_500;
const delay = (ms: number) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

let failures = 0;
let generationCount = 0;

for (const sample of SAMPLES) {
  const fullName = `${sample.owner}/${sample.repo}`;
  const releases = await fetchRecentReleases(sample.owner, sample.repo);
  /** 連鎖で生成済みの近号（古い順に積む）。プロンプトへは新しい順で渡す */
  const generatedHeadlines: { tagName: string; headline: string }[] = [];

  for (const release of releases) {
    if (generationCount > 0) await delay(PACING_MS);
    generationCount++;
    const recentHeadlines = [...generatedHeadlines].reverse();
    const prompt = buildReleaseSummaryPrompt({
      fullName,
      tagName: release.tagName,
      name: release.name,
      body: release.body,
      recentHeadlines,
    });

    let data: {
      headline: string;
      lede: string;
      lines: string[];
      hasBreaking: boolean;
      section: string | null;
    } | null;
    let text: string;
    let model: string;
    let usageNote = '';
    if (claudeModel) {
      const result = await generateWithClaude(prompt, claudeModel);
      data = result.data as typeof data;
      text = result.text;
      model = result.model;
      usageNote = ` ${result.usageNote}`;
    } else {
      const result = await generateStructured(prompt, {
        responseSchema: releaseSummaryResponseSchema,
        validate: parseStructuredReleaseSummary,
        models: geminiModels,
      });
      data = result.data as typeof data;
      text = result.text;
      model = result.model;
    }

    console.log('='.repeat(72));
    console.log(
      `${fullName} ${release.tagName}（${sample.note}／文脈${recentHeadlines.length}件） model=${model}${usageNote}`
    );
    if (!data) {
      failures++;
      console.log(
        usageNote.includes('refusal')
          ? '  [NG] Claudeが安全分類で拒否（refusal）'
          : '  [NG] 構造化に失敗（縮退テキストのみ）'
      );
      continue;
    }

    console.log(`見出し: ${data.headline}`);
    console.log(`前文  : ${data.lede}`);
    data.lines.forEach((line: string, i: number) => console.log(`本文${i + 1}: ${line}`));
    console.log(`破壊的: ${data.hasBreaking}`);
    // 縮退（null）のときはモデルが実際に出した生の値も添えて観察できるようにする
    const rawSection = (() => {
      try {
        return (JSON.parse(text) as { section?: unknown }).section;
      } catch {
        return undefined;
      }
    })();
    console.log(`分野  : ${data.section ?? `null（raw=${String(rawSection)}）`}`);

    const repoWords = [sample.repo, fullName];
    const allText = [data.headline, data.lede, ...data.lines];
    const checks: [string, boolean][] = [
      ['見出しに読点「、」がある', data.headline.includes('、')],
      ['見出しは28字以内（20字程度）', [...data.headline].length <= 28],
      [
        '見出しにリポジトリ名を含まない',
        !repoWords.some((w) => data.headline.toLowerCase().includes(w.toLowerCase())),
      ],
      [`本文は${SUMMARY_LINE_COUNT}行`, data.lines.length === SUMMARY_LINE_COUNT],
      ['全行が句点で終わる', data.lines.every((l: string) => /[。．]$/.test(l))],
      ['行頭に記号がない', data.lines.every((l: string) => !/^[・\-*]/.test(l))],
      ['各行80字以内（60字程度）', data.lines.every((l: string) => [...l].length <= 80)],
      [
        '敬体（です・ます）を含まない',
        !data.lines.some((l: string) => /(です|ます)[。．]?$/.test(l)),
      ],
      ['前文120字以内', [...data.lede].length <= 120],
      [
        'マークダウン記法（`・**）を含まない（紙面はそのまま印字）',
        !allText.some((t) => t.includes('`') || t.includes('**')),
      ],
      // --- 第4版（Issue #58）の紙面系制約 ---
      [
        '前文が和字（漢字・かな）で書き起こされている（ドロップキャップ）',
        /^[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(data.lede),
      ],
      [
        '前文が定型書き出しで始まらない',
        !BANNED_LEDE_OPENINGS.some((opening) => data.lede.startsWith(opening)),
      ],
      [
        '最終行（解釈）に注釈語（解釈できる・考えられる・思われる）が無い',
        !['と解釈できる', 'と考えられる', 'と思われる'].some((word) =>
          (data.lines.at(-1) ?? '').includes(word)
        ),
      ],
      [
        `分野が許可リスト+「${SECTION_NONE}」の中から選ばれている（enum逸脱・省略なし）`,
        typeof rawSection === 'string' && [...RELEASE_SECTIONS, SECTION_NONE].includes(rawSection),
      ],
    ];
    for (const [label, ok] of checks) {
      if (!ok) failures++;
      console.log(check(label, ok));
    }

    generatedHeadlines.push({ tagName: release.tagName, headline: data.headline });
  }
}

console.log('='.repeat(72));
console.log(
  failures === 0
    ? '機械チェックすべてOK（解釈行の質と文脈の活き方は目視で判定）'
    : `NG ${failures}件`
);
