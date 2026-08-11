import { describe, expect, it } from 'vitest';
import { buildReleaseSummaryPrompt } from '@/lib/gemini/prompts';
import { RELEASE_SECTIONS, SECTION_NONE } from '@/lib/gemini/structured';

const base = {
  fullName: 'vercel/next.js',
  tagName: 'v16.2.0',
  name: 'v16.2.0',
  body: '## Changes\n- Fixed a bug',
  recentHeadlines: [],
};

describe('buildReleaseSummaryPrompt', () => {
  it('リポジトリ名・タグ・本文を含む', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('リポジトリ: vercel/next.js');
    expect(prompt).toContain('(v16.2.0)');
    expect(prompt).toContain('- Fixed a bug');
    expect(prompt).toContain('3行');
  });

  it('構造化出力の5項目を指示する', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('5項目');
    expect(prompt).toContain('JSON');
    expect(prompt).toContain('headline');
    expect(prompt).toContain('lede');
    expect(prompt).toContain('lines');
    expect(prompt).toContain('hasBreaking');
    expect(prompt).toContain('- section:');
  });

  it('常体の新聞文体を指示し敬体を禁じる（第3版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('常体（だ・である）');
    expect(prompt).toContain('敬体（です・ます）は使わない');
  });

  it('紙面はマークダウンを解釈しないため、コード記法などの記法を禁じる', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('マークダウン記法は使わず');
    expect(prompt).toContain('バッククォート');
  });

  it('平明な文章と技術用語の直訳禁止を指示する（第4版・編集長裁定）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('一つの文には一つの事柄だけ');
    expect(prompt).toContain('技術用語を無理に和訳してはいけません');
    expect(prompt).toContain('直訳の造語を作らない');
  });

  it('見出しに読点区切りの新聞構文と例を指示する（第3版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('「〈主語となる固有名詞〉、〈動詞句の体言止め〉」');
    expect(prompt).toContain('20字程度');
    expect(prompt).toContain('リポジトリ名ではなく');
    expect(prompt).toContain('リポジトリ名・製品名・バージョン番号は見出しに入れない');
    expect(prompt).toContain('修正中心のリリースでは、対象領域を主語に');
    expect(prompt).toContain('「Turbopackキャッシュ、既定を反転」');
    expect(prompt).toContain('「TypedSQL、複数スキーマへ」');
  });

  it('lines に句点終わりの完全文と行長の目安を指示する（第3版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('句点「。」で終わる完全な一文');
    expect(prompt).toContain('60字程度');
  });

  it('lines の最終行に事実でなく解釈を指示する（第3版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('最終行: 事実の繰り返しではなく解釈');
    expect(prompt).toContain('開発者に何を意味するか');
    expect(prompt).toContain('リリースノートから読み取れる範囲');
    expect(prompt).toContain('一般論');
  });

  it('前文の書き起こし規則を指示する（第4版: 和字のドロップキャップ・定型書き出しの禁止）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('ドロップキャップ');
    expect(prompt).toContain('日本語の文字（漢字・ひらがな・カタカナ）で書き起こし');
    expect(prompt).toContain('英数字・記号・かぎ括弧から始めない');
    expect(prompt).toContain(
      '「◯◯ v1.2.3は」のように英字の製品名・バージョン名から書き始めるのは禁止'
    );
    // 禁止は具体例つきでないと効かない（#51の学び）。空白を作らないよう正の型も同時に示す
    expect(prompt).toContain('書き出しはこのリリース固有の主題から入ります');
    expect(prompt).toContain('「今回のリリースでは」');
    expect(prompt).toContain('「本リリースでは」');
    expect(prompt).toContain('「このリリースでは」');
    expect(prompt).toContain('定型の書き出しも禁止');
    // 完成形の例文は複写されるため、型はプレースホルダで示す
    expect(prompt).toContain('「米◯◯社の」');
    // 見出しへのリポジトリ名混入の禁止は、弱いモデルが禁止例の形まで複写するため例なしの散文で書く
    expect(prompt).toContain('リポジトリ名を主語の一部に使うのも不可');
  });

  it('section に許可リストの全分野と逃げ道を提示する（第4版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    for (const section of RELEASE_SECTIONS) {
      expect(prompt).toContain(section);
    }
    expect(prompt).toContain(`「${SECTION_NONE}」を選んでください`);
    expect(prompt).toContain('無理に当てはめない');
    // 分野は号の主題でなく銘柄の性格で選ぶ（号ごとの看板の揺れを防ぐ）
    expect(prompt).toContain('リポジトリ本体の性格で選んでください');
  });

  it('近号の見出しがあれば文脈ブロックとして載せ、使途を解釈行に限定する（第4版）', () => {
    const prompt = buildReleaseSummaryPrompt({
      ...base,
      recentHeadlines: [
        { tagName: 'v16.1.0', headline: 'Turbopackキャッシュ、既定を反転' },
        { tagName: 'v16.0.5', headline: 'ビルド実行系、修正を重ねる' },
      ],
    });
    expect(prompt).toContain('参考: 同じリポジトリの近号の見出し（新しい順）');
    expect(prompt).toContain('- v16.1.0「Turbopackキャッシュ、既定を反転」');
    expect(prompt).toContain('- v16.0.5「ビルド実行系、修正を重ねる」');
    expect(prompt).toContain('最終行（解釈）の文脈');
    expect(prompt).toContain('近号に書かれた事実を今号の記事へ持ち込まず');
  });

  it('近号の見出しが無ければ文脈ブロック自体を出さない（第4版）', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).not.toContain('近号の見出し');
    expect(prompt).not.toContain('参考:');
  });

  it('破壊的変更の判定基準を明示する', () => {
    const prompt = buildReleaseSummaryPrompt(base);
    expect(prompt).toContain('hasBreaking を true にする変更の例');
    expect(prompt).toContain('削除や改名');
    expect(prompt).toContain('既定値の変更');
    expect(prompt).toContain('マイグレーション');
    expect(prompt).toContain('最低バージョン');
  });

  it('リリース名がnullならタグ名で代替する', () => {
    const prompt = buildReleaseSummaryPrompt({ ...base, name: null });
    expect(prompt).toContain('リリース: v16.2.0 (v16.2.0)');
  });

  it('本文が長すぎる場合は8000文字で打ち切り省略マーカーを付ける', () => {
    const longBody = 'a'.repeat(10000);
    const prompt = buildReleaseSummaryPrompt({ ...base, body: longBody });
    expect(prompt).toContain('...(以下省略)');
    expect(prompt).not.toContain('a'.repeat(8001));
    expect(prompt).toContain('a'.repeat(8000));
  });

  it('本文が上限以下ならそのまま埋め込む', () => {
    const prompt = buildReleaseSummaryPrompt({ ...base, body: 'short body' });
    expect(prompt).toContain('short body');
    expect(prompt).not.toContain('...(以下省略)');
  });
});
