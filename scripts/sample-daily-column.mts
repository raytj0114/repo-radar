/**
 * 観測手記プロンプトの実生成サンプラ（開発用ツール。アプリからは参照しない）。
 *
 * プロンプトを調整するときの標準検証法: 実装と同一経路
 * （composeColumnMaterial → buildDailyColumnPrompt → generateStructured → parseStructuredDailyColumn）で
 * 実素材から手記を生成し、文体契約と捏造ガードを機械チェック+目視で確かめる。
 * **DBには一切書かない**（キャッシュを汚さない）。scripts/sample-release-summary.mts と同じ方式。
 *
 * 素材は毎回GitHubから作る: 毛色の違う4銘柄の最新リリースを実経路（buildReleaseSummaryPrompt →
 * generateStructured）で要約し、その要約だけを手記の素材にする ＝ 本番と同じ「共有要約プールから書く」形。
 *
 * 実行: プロジェクトルートで
 *   npx -y tsx scripts/sample-daily-column.mts
 *   npx -y tsx scripts/sample-daily-column.mts --model=gemini-2.5-flash
 * コスト: 1巡 = 要約4回 + 手記1回 = AI 5回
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
const { buildReleaseSummaryPrompt, buildDailyColumnPrompt } = await import(
  new URL('../src/lib/gemini/prompts.ts', import.meta.url).href
);
const { generateStructured } = await import(
  new URL('../src/lib/gemini/client.ts', import.meta.url).href
);
const { parseStructuredReleaseSummary, releaseSummaryResponseSchema } = await import(
  new URL('../src/lib/gemini/structured.ts', import.meta.url).href
);
const {
  parseStructuredDailyColumn,
  dailyColumnResponseSchema,
  COLUMN_PARAGRAPH_COUNT,
  COLUMN_CHARS_MIN,
  COLUMN_CHARS_MAX,
} = await import(new URL('../src/lib/gemini/column.ts', import.meta.url).href);
const { composeColumnMaterial } = await import(
  new URL('../src/lib/daily-column.ts', import.meta.url).href
);

type Sample = { owner: string; repo: string; note: string };

// 毛色の違う4本（要約サンプラと同じ顔ぶれ。1日の観測域の縮図として使う）
const SAMPLES: Sample[] = [
  { owner: 'vercel', repo: 'next.js', note: 'フレームワークの大型リリース' },
  { owner: 'prisma', repo: 'prisma', note: 'モノレポ系・コード記法が多い' },
  { owner: 'vitest-dev', repo: 'vitest', note: '修正のみのパッチが多い' },
  { owner: 'expressjs', repo: 'express', note: '古参・本文が短い傾向' },
];

/** プロンプトの禁止列挙と揃えた語（prompts.ts と同語） */
const BANNED_GENERALITIES = [
  '安定性が向上',
  '開発体験が向上',
  '開発は日々進歩',
  '日々進化',
  'ますます便利',
];
const BANNED_ANNOTATIONS = [
  'と解釈できる',
  'と考えられる',
  'と思われる',
  '窺える',
  'うかがえる',
  '見て取れる',
];
/** 結びに置くと随筆が広報文になる抽象語（プロンプトの「抽象的な効能」の禁止と対） */
const BANNED_BENEFITS = ['安定性', '開発体験', '生産性', '利便性'];
const BANNED_ADDRESSING = ['すべきだ', 'しよう。', '確認して', 'おすすめ', '注意したい'];
const BANNED_OPENINGS = ['本日は', '今日は', '今回は'];

/** 無料枠のRPM上限を踏んでフォールバックに落ちないための生成間隔 */
const PACING_MS = 6_500;
const delay = (ms: number) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

const modelArg = process.argv.find((arg) => arg.startsWith('--model='))?.slice('--model='.length);
const models = modelArg ? [modelArg] : undefined;

/** composeColumnMaterial の戻り（動的importなので型は明示する） */
type MaterialEntry = { fullName: string; tagName: string; headline: string; lines: string[] };

type ReleaseSample = { tagName: string; name: string | null; body: string; publishedAt: string };

/** 最新リリース1本（draft除外・公開日あり）。手記の素材はその日の1件ずつでよい */
async function fetchLatestRelease(owner: string, repo: string): Promise<ReleaseSample | null> {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=5`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${env.GITHUB_API_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error(`GitHub ${owner}/${repo}: ${res.status}`);
  const json = (await res.json()) as {
    tag_name: string;
    name: string | null;
    body: string | null;
    draft: boolean;
    published_at: string | null;
  }[];
  const release = json.find((item) => !item.draft && item.published_at !== null);
  return release
    ? {
        tagName: release.tag_name,
        name: release.name,
        body: release.body ?? '',
        publishedAt: release.published_at as string,
      }
    : null;
}

function check(label: string, ok: boolean): string {
  return `  [${ok ? 'OK' : 'NG'}] ${label}`;
}

let failures = 0;
let generationCount = 0;

// --- 素材づくり: 4銘柄の最新リリースを実経路で要約する（本番のcronがやっていること） ---
const repos: { owner: string; repo: string; fullName: string }[] = [];
const releasesByRepo = new Map<string, unknown[]>();
const summariesByKey = new Map<string, unknown>();

for (const sample of SAMPLES) {
  const fullName = `${sample.owner}/${sample.repo}`;
  const release = await fetchLatestRelease(sample.owner, sample.repo);
  if (!release) {
    console.log(`（${fullName}: 公開リリースが取れなかったので素材から外す）`);
    continue;
  }

  if (generationCount > 0) await delay(PACING_MS);
  generationCount++;
  const { data } = await generateStructured(
    buildReleaseSummaryPrompt({
      fullName,
      tagName: release.tagName,
      name: release.name,
      body: release.body,
      recentHeadlines: [],
    }),
    {
      responseSchema: releaseSummaryResponseSchema,
      validate: parseStructuredReleaseSummary,
      models,
    }
  );
  if (!data) {
    console.log(`（${fullName}: 要約の構造化に失敗したので素材から外す）`);
    continue;
  }

  repos.push({ owner: sample.owner, repo: sample.repo, fullName });
  releasesByRepo.set(fullName.toLowerCase(), [
    {
      id: generationCount,
      tag_name: release.tagName,
      name: release.name,
      body: release.body,
      draft: false,
      prerelease: false,
      html_url: `https://github.com/${fullName}/releases/tag/${release.tagName}`,
      published_at: release.publishedAt,
    },
  ]);
  summariesByKey.set(`${fullName.toLowerCase()}@${release.tagName}`, {
    summary: data.lines.map((line: string) => `・${line}`).join('\n'),
    headline: data.headline,
    hasBreaking: data.hasBreaking,
    section: data.section,
  });
  console.log(`素材: ${fullName} ${release.tagName}「${data.headline}」（${sample.note}）`);
}

if (repos.length === 0) {
  console.log('素材が1件も作れなかったので中止する（本番なら休載）');
  process.exit(1);
}

// --- 手記の生成（実装と同一経路） ---
const material = composeColumnMaterial({
  repos,
  releasesInThisWindow: releasesByRepo,
  summariesByKey,
});
const day = new Date().toISOString().slice(0, 10);
const prompt = buildDailyColumnPrompt({
  day,
  material: material.entries,
  recentOpenings: [],
  omittedCount: material.omittedCount,
});

await delay(PACING_MS);
const { data: column, model } = await generateStructured(prompt, {
  responseSchema: dailyColumnResponseSchema,
  validate: parseStructuredDailyColumn,
  models,
});

console.log('='.repeat(72));
console.log(`観測手記（素材${material.entries.length}件） model=${model}`);
if (!column) {
  console.log('  [NG] 構造化に失敗（本番なら書かずに休載＝翌日のバックフィルへ）');
  process.exit(1);
}

column.paragraphs.forEach((paragraph: string, i: number) => console.log(`${i + 1}: ${paragraph}`));

const body = column.paragraphs.join('');
const totalChars = [...body].length;
const materialText = material.entries
  .map((entry: MaterialEntry) => [entry.fullName, entry.tagName, entry.headline, ...entry.lines].join(' '))
  .join(' ');

/** 手記に現れる算用数字・バージョン列・英字トークン。素材に無いものは捏造 */
const groundingTokens = [...body.matchAll(/[A-Za-z][A-Za-z0-9.\-_]{1,}|[0-9][0-9.]*/g)].map(
  (match) => match[0]
);
// 突合は大文字小文字を無視する。新聞の地の文は Express のように製品名を大文字で始めるが、
// 素材の fullName は小文字（expressjs/express）なので、厳密一致だと正しい表記を捏造扱いにしてしまう
const materialTextLower = materialText.toLowerCase();
const ungrounded = groundingTokens.filter(
  (token) => !materialTextLower.includes(token.toLowerCase())
);

const checks: [string, boolean][] = [
  [`段落がちょうど${COLUMN_PARAGRAPH_COUNT}`, column.paragraphs.length === COLUMN_PARAGRAPH_COUNT],
  [
    `総字数が${COLUMN_CHARS_MIN}〜${COLUMN_CHARS_MAX}字（実測${totalChars}）`,
    totalChars >= COLUMN_CHARS_MIN && totalChars <= COLUMN_CHARS_MAX,
  ],
  [
    '全段落が句点で終わる',
    column.paragraphs.every((paragraph: string) => /[。．]$/.test(paragraph)),
  ],
  ['敬体（です・ます）を含まない', !/(です|ます)[。、．]/.test(body)],
  [
    'マークダウン記法・小見出しを含まない（紙面はそのまま印字）',
    !body.includes('`') && !body.includes('**') && !body.includes('#'),
  ],
  [
    '段落頭に記号がない',
    column.paragraphs.every((paragraph: string) => !/^[・\-*]/.test(paragraph)),
  ],
  [
    '和字（漢字・かな）で書き起こされている',
    /^[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(column.paragraphs[0]),
  ],
  ['数え上げの書き出しでない', !BANNED_OPENINGS.some((w) => column.paragraphs[0].startsWith(w))],
  ['注釈語で結んでいない', !BANNED_ANNOTATIONS.some((w) => body.includes(w))],
  ['一般論の常套句が無い', !BANNED_GENERALITIES.some((w) => body.includes(w))],
  ['抽象的な効能語で締めていない', !BANNED_BENEFITS.some((w) => body.includes(w))],
  ['読者への呼びかけ・指示が無い', !BANNED_ADDRESSING.some((w) => body.includes(w))],
  // --- 今回の目玉: 捏造と複写を目視でなく機械で見張る ---
  [
    `素材に無い数字・固有名詞が無い${ungrounded.length > 0 ? `（${ungrounded.join(' / ')}）` : ''}`,
    ungrounded.length === 0,
  ],
  // 欧文名のカタカナ音写を捕まえる網。素材の固有名詞を素材の表記で引いていれば必ず1つは残る
  // （音写すると英字が1つも出ないまま上の捏造ガードを素通りする ＝ 1巡目に実際に起きた）
  [
    '固有名詞を素材の表記（欧文）のまま引いている',
    groundingTokens.some((token) => /[A-Za-z]/.test(token)),
  ],
  [
    '素材の見出しをそのまま写していない',
    !material.entries.some((entry: MaterialEntry) => body.includes(entry.headline)),
  ],
];

for (const [label, ok] of checks) {
  if (!ok) failures++;
  console.log(check(label, ok));
}

console.log('='.repeat(72));
console.log(
  failures === 0
    ? '機械チェックすべてOK（随筆としての質と切り口は目視で判定）'
    : `NG ${failures}件`
);
