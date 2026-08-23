/**
 * 依存の系譜プロンプトの実生成サンプラ（開発用ツール。アプリからは参照しない）。
 *
 * プロンプトを調整するときの標準検証法: 実装と同一経路
 * （composeHistoryMaterial → buildRepoHistoryPrompt → generateStructured → parseStructuredRepoHistory）で
 * 著名リポジトリの実データから来歴を生成し、文体契約と**年代の捏造ガード**を機械チェック+目視で確かめる。
 * **DBには一切書かない**（キャッシュを汚さない）。scripts/sample-daily-column.mts と同じ方式。
 *
 * 来歴は「歴史」を名乗る欄なので、機械チェックの目玉は年代の事実性:
 * 本文の漢数字年（二〇二四年）を算用数字へ戻し、素材（年表・作成日）に実在する年か突合する。
 * ただし機械で見えるのは「実在する年か」まで——**その年に本当にその出来事があったか**は
 * 著名リポジトリを選んで目視で確かめる（Issue #60 のマージ前DoD）。
 *
 * 実行: プロジェクトルートで
 *   npx -y tsx scripts/sample-repo-history.mts
 *   npx -y tsx scripts/sample-repo-history.mts --model=gemini-2.5-flash
 * コスト: 1巡 = 来歴2回 = AI 2回（GitHub取得は 2銘柄 × 最大4リクエスト）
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
const { buildRepoHistoryPrompt } = await import(
  new URL('../src/lib/gemini/prompts.ts', import.meta.url).href
);
const { generateStructured } = await import(
  new URL('../src/lib/gemini/client.ts', import.meta.url).href
);
const {
  parseStructuredRepoHistory,
  repoHistoryResponseSchema,
  HISTORY_PARAGRAPH_COUNT,
  HISTORY_CHARS_MIN,
  HISTORY_CHARS_MAX,
  HISTORY_TITLE_MAX_CHARS,
} = await import(new URL('../src/lib/gemini/history.ts', import.meta.url).href);
const { composeHistoryMaterial } = await import(
  new URL('../src/lib/repo-history.ts', import.meta.url).href
);

type Sample = { owner: string; repo: string; note: string };

// 来歴の年代を目視で検証できる著名どころ（誰でも節目を知っている2本）
const SAMPLES: Sample[] = [
  { owner: 'expressjs', repo: 'express', note: '古参・v4の長い静止とv5' },
  { owner: 'facebook', repo: 'react', note: 'メジャーの節目が多い' },
];

/** プロンプトの禁止列挙と揃えた語（prompts.ts と同語） */
const BANNED_ANNOTATIONS = [
  'と解釈できる',
  'と考えられる',
  'と思われる',
  '窺える',
  'うかがえる',
  '見て取れる',
];
const BANNED_GENERALITIES = ['進化を続けて', '愛され続けて', '今後が期待', '進化の歴史'];
const BANNED_ADDRESSING = ['すべきだ', 'しよう。', '確認して', 'おすすめ', '注意したい'];

/** 無料枠のRPM上限を踏んでフォールバックに落ちないための生成間隔 */
const PACING_MS = 6_500;
const delay = (ms: number) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

const modelArg = process.argv.find((arg) => arg.startsWith('--model='))?.slice('--model='.length);
const models = modelArg ? [modelArg] : undefined;

const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${env.GITHUB_API_TOKEN}`,
  'X-GitHub-Api-Version': '2022-11-28',
};

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: GITHUB_HEADERS });
  if (!res.ok) throw new Error(`GitHub ${url}: ${res.status}`);
  return res.json();
}

/** 実装の既定と同じ取得幅（100件×最大3ページ=300件）。draftは実装側と同じく除外する */
async function fetchAllReleases(owner: string, repo: string): Promise<unknown[]> {
  const releases: unknown[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = (await fetchJson(
      `https://api.github.com/repos/${owner}/${repo}/releases?per_page=100&page=${page}`
    )) as { draft: boolean }[];
    releases.push(...batch.filter((release) => !release.draft));
    if (batch.length < 100) break;
  }
  return releases;
}

/** 漢数字の年（二〇二四）を算用数字へ戻す。位取り（二千二十四）は来歴のプロンプト型に無いので見ない */
const KANJI_DIGIT: Record<string, string> = {
  〇: '0',
  一: '1',
  二: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
};
function kanjiYearToNumber(kanji: string): number {
  return Number([...kanji].map((char) => KANJI_DIGIT[char] ?? '?').join(''));
}

function check(label: string, ok: boolean): string {
  return `  [${ok ? 'OK' : 'NG'}] ${label}`;
}

let failures = 0;
let generationCount = 0;

for (const sample of SAMPLES) {
  const fullName = `${sample.owner}/${sample.repo}`;
  const repoMeta = await fetchJson(`https://api.github.com/repos/${sample.owner}/${sample.repo}`);
  const releases = await fetchAllReleases(sample.owner, sample.repo);
  // 実装と同一経路。型は実装側のZodスキーマが許すフィールドだけ読む
  const material = composeHistoryMaterial(repoMeta as never, releases as never);
  const prompt = buildRepoHistoryPrompt(material);

  if (generationCount > 0) await delay(PACING_MS);
  generationCount++;
  const { data: history, model } = await generateStructured(prompt, {
    responseSchema: repoHistoryResponseSchema,
    validate: parseStructuredRepoHistory,
    models,
  });

  console.log('='.repeat(72));
  console.log(
    `依存の系譜: ${fullName}（${sample.note}）年表${material.timeline.length}件・抜粋${material.excerpts.length}件 model=${model}`
  );
  if (!history) {
    failures++;
    console.log('  [NG] 構造化に失敗（本番なら書かずに翌日の輪番へ）');
    continue;
  }

  console.log(`題: ${history.title}`);
  history.paragraphs.forEach((paragraph: string, i: number) =>
    console.log(`${i + 1}: ${paragraph}`)
  );

  const body = history.paragraphs.join('');
  const totalChars = [...body].length;
  const materialText = [
    material.fullName,
    material.description ?? '',
    material.createdAt ?? '',
    String(material.stars),
    ...material.timeline.map((entry: { tagName: string; publishedAt: string }) =>
      [entry.tagName, entry.publishedAt].join(' ')
    ),
    ...material.excerpts.map((entry: { tagName: string; name: string | null; body: string }) =>
      [entry.tagName, entry.name ?? '', entry.body].join(' ')
    ),
  ].join(' ');
  const materialTextLower = materialText.toLowerCase();

  // 素材に実在する年の集合（年表の日付・作成日）。本文の漢数字年はこの中に無ければ捏造
  const materialYears = new Set(
    [...materialText.matchAll(/\b(19|20)\d{2}\b/g)].map((match) => Number(match[0]))
  );
  const kanjiYears = [...`${history.title}${body}`.matchAll(/([〇一二三四五六七八九]{4})年/g)].map(
    (match) => match[1]
  );
  const ungroundedYears = kanjiYears
    .map(kanjiYearToNumber)
    .filter((year) => !materialYears.has(year));

  // 算用数字・英字トークン（バージョン番号・製品名）は素材に現れる綴りのみ（column サンプラと同じ網）
  const groundingTokens = [...body.matchAll(/[A-Za-z][A-Za-z0-9.\-_]{1,}|[0-9][0-9.]*/g)].map(
    (match) => match[0]
  );
  const ungrounded = groundingTokens.filter(
    (token) => !materialTextLower.includes(token.toLowerCase())
  );

  // 数字の節度（プロンプト第2版）: バージョン番号は多くて3つ・先行版の名は書かない。
  // 初版のプレビュー実生成で「v15.5.11からv15.5.23に至る」「canary.14」と年表の写しに
  // なったことへの対策で、破ると読み物でなく目録に戻る
  const versionTokens = [...body.matchAll(/v?d+.d+(?:.d+)?/g)].map((m) => m[0]);
  const prereleaseWords = [...body.matchAll(/canary|beta|rc|alpha/gi)].map((m) => m[0]);

  // 複写ガード: 抜粋の一文（20字以上の断片）を丸写ししていないか
  const copiedExcerpt = material.excerpts.some((entry: { body: string }) =>
    entry.body
      .split(/\r?\n/)
      .map((line: string) => line.trim())
      .filter((line: string) => line.length >= 20)
      .some((line: string) => body.includes(line))
  );

  const checks: [string, boolean][] = [
    [
      `段落がちょうど${HISTORY_PARAGRAPH_COUNT}`,
      history.paragraphs.length === HISTORY_PARAGRAPH_COUNT,
    ],
    [
      `総字数が${HISTORY_CHARS_MIN}〜${HISTORY_CHARS_MAX}字（実測${totalChars}）`,
      totalChars >= HISTORY_CHARS_MIN && totalChars <= HISTORY_CHARS_MAX,
    ],
    [
      `題が「〈製品名〉——〈読みの主題〉」の型（${HISTORY_TITLE_MAX_CHARS}字以内・句点なし）`,
      history.title.includes('——') &&
        [...history.title].length <= HISTORY_TITLE_MAX_CHARS &&
        !history.title.endsWith('。'),
    ],
    [
      '全段落が句点で終わる',
      history.paragraphs.every((paragraph: string) => /[。．]$/.test(paragraph)),
    ],
    ['敬体（です・ます）を含まない', !/(です|ます)[。、．]/.test(body)],
    [
      'マークダウン記法・小見出しを含まない（紙面はそのまま印字・放送はそのまま朗読）',
      !body.includes('`') && !body.includes('**') && !body.includes('#'),
    ],
    [
      '段落頭に記号がない',
      history.paragraphs.every((paragraph: string) => !/^[・\-*]/.test(paragraph)),
    ],
    [
      '和字（漢字・かな）で書き起こされている',
      /^[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(history.paragraphs[0]),
    ],
    ['注釈語で結んでいない', !BANNED_ANNOTATIONS.some((word) => body.includes(word))],
    ['一般論の常套句が無い', !BANNED_GENERALITIES.some((word) => body.includes(word))],
    ['読者への呼びかけ・指示が無い', !BANNED_ADDRESSING.some((word) => body.includes(word))],
    [
      `バージョン番号が3つ以内（実測${versionTokens.length}: ${versionTokens.join(' / ') || 'なし'}）`,
      versionTokens.length <= 3,
    ],
    [
      `先行版の名（canary/beta/rc/alpha）を書いていない${prereleaseWords.length > 0 ? `（${prereleaseWords.join(' / ')}）` : ''}`,
      prereleaseWords.length === 0,
    ],
    // --- 目玉: 年代の捏造を機械で見張る（実在しない年） ---
    [
      `漢数字の年がすべて素材に実在する${ungroundedYears.length > 0 ? `（捏造疑い: ${ungroundedYears.join(' / ')}）` : ''}`,
      ungroundedYears.length === 0,
    ],
    [
      `素材に無い数字・固有名詞が無い${ungrounded.length > 0 ? `（${ungrounded.join(' / ')}）` : ''}`,
      ungrounded.length === 0,
    ],
    ['抜粋の文をそのまま写していない', !copiedExcerpt],
  ];

  for (const [label, ok] of checks) {
    if (!ok) failures++;
    console.log(check(label, ok));
  }
}

console.log('='.repeat(72));
console.log(
  failures === 0
    ? '機械チェックすべてOK（**年代の事実性そのもの**——その年にその出来事があったか——は目視で判定。Issue #60 のDoD）'
    : `NG ${failures}件`
);
