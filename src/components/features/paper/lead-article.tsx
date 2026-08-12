import { Fragment } from 'react';
import Link from 'next/link';
import type { DigestEntry } from '@/lib/digest';
import { splitJaPhrases } from '@/lib/format';
import { composeLeadBody, summaryParagraphs } from '@/lib/paper';
import styles from './paper.module.css';

/** 要約が無いエントリの地の文。noteless の意味は digest.ts の定義に従う */
function fallbackParagraph(entry: DigestEntry): string {
  return (entry.noteless ?? true)
    ? 'このリリースにノートは無い。着信の事実のみを報じる。'
    : '要約は組版に間に合わなかった。明朝の版までに補われる見込みである。';
}

/** リリースの原典（GitHubのリリースページ）。銘柄面のリリース行と同じ行き先の規約 */
function releaseUrl(entry: DigestEntry): string {
  return `https://github.com/${entry.owner}/${entry.repo}/releases/tag/${encodeURIComponent(entry.tagName)}`;
}

/**
 * 見出し脇の刷り込み行。紙面のリンク規約に従い、銘柄名は銘柄面へ（短信・相場・沈黙と同じ）、
 * リリース番号は原典＝GitHubのリリースへ（銘柄面のリリース行と同じ）それぞれ結ぶ
 */
function ArticleSub({ entry }: { entry: DigestEntry }) {
  return (
    <>
      <Link href={`/repos/${entry.owner}/${entry.repo}`}>{entry.fullName}</Link>
      {'　'}
      <a href={releaseUrl(entry)} target="_blank" rel="noopener noreferrer">
        {entry.tagName}
      </a>
      {entry.hasBreaking === true && <span className={styles.breaking}>　【破壊的変更】</span>}
    </>
  );
}

/**
 * 一面の解釈行の囲み（Issue #57、配置と署名は #66 で再裁定）。
 *
 * 枠は事実の後に置く一段の解釈で、記事の着地点そのもの——だから本文の末尾に立てる
 * （段落の間に挟むと解釈が事実の途中に来て、記事が事実で終わる）。
 * ダーシの署名は枠の中に入れる。#66 は当初これを「枠＝別人の一言コラム」と退けたが、
 * それは「枠＝本文の一節の抜き出し」という前提での判断だった。実物を読んだ結果、枠は
 * 観測員が名乗って述べる一言＝署名解説で、上の本文は本紙の報道、と読み替えた。
 * この形はモック02-broadsheetが出典行を置いていた位置と同じで、銘柄面のAI要約
 * （`——AI要約（タグ）`）とも同じ語彙になる。記事末の「（観測員）」は二重署名になるので廃した。
 *
 * 折り返しはサーバー側で決める。和文は既定でどこでも折れるため「現／場」のように語中で
 * 割れるが、CSSの `word-break: auto-phrase` は Chromium にしか無く iOS Safari では効かない
 * （#66の実機で確認）。`splitJaPhrases` の境目に `<wbr>` を差し、CSS側は `keep-all` で
 * 「差した位置だけで折る」に倒す
 */
function Pullquote({ line }: { line: string }) {
  const phrases = splitJaPhrases(line);
  return (
    <div className={styles.pullquote}>
      <span className={styles.quoteLine}>
        {phrases.map((phrase, index) => (
          <Fragment key={index}>
            {index > 0 && <wbr />}
            {phrase}
          </Fragment>
        ))}
      </span>
      <small>——観測員</small>
    </div>
  );
}

/**
 * 一面トップ。headline が無い旧キャッシュはタグ名を見出し代わりにする（Issue #31 注記）。
 * lede（前文）があればドロップキャップ付きの導入段落として組み、
 * 最終行（解釈）は本文から抜き出して囲み引用に大きく組む（Issue #57）。
 * 署名は囲みが背負うため、要約の契約が崩れて囲みが組めない号には署名も出ない
 * （解釈が立っていない号に観測員の一言だけが残らないようにする。#66の裁定）
 */
export function LeadArticle({ entry }: { entry: DigestEntry }) {
  const { paragraphs, pullquote } = composeLeadBody(entry.summary);
  return (
    <article>
      <h2 className={styles.leadHd}>
        <Link href={`/repos/${entry.owner}/${entry.repo}`}>
          {entry.headline ?? `${entry.repo}　${entry.tagName}`}
        </Link>
      </h2>
      <p className={styles.leadSub}>
        <ArticleSub entry={entry} />
      </p>
      <div className={styles.leadBody}>
        {entry.lede ? <p className={styles.lede}>{entry.lede}</p> : null}
        {paragraphs.length > 0 ? (
          paragraphs.map((line, index) => <p key={index}>{line}</p>)
        ) : (
          <p>{fallbackParagraph(entry)}</p>
        )}
        {pullquote !== null && <Pullquote line={pullquote} />}
      </div>
    </article>
  );
}

/**
 * 二番手記事。一面より一回り小さい見出しで、右に短信を従える。
 * 欄名には銘柄の分野看板を掲げる（Issue #58。モック02-broadsheetの「データ基盤」の位置）。
 * section が無い旧エントリは看板なしで組む＝欄単位の縮退で枠は崩さない
 */
export function SecondArticle({ entry }: { entry: DigestEntry }) {
  const paragraphs = summaryParagraphs(entry.summary);
  return (
    <article className={styles.article}>
      {entry.section ? <span className={styles.kanban}>{entry.section}</span> : null}
      <h3 className={styles.smallHd}>
        <Link href={`/repos/${entry.owner}/${entry.repo}`}>
          {entry.headline ?? `${entry.repo}　${entry.tagName}`}
        </Link>
        <small>
          <ArticleSub entry={entry} />
        </small>
      </h3>
      {entry.lede ? <p>{entry.lede}</p> : null}
      {paragraphs.length > 0 ? (
        paragraphs.map((line, index) => <p key={index}>{line}</p>)
      ) : (
        <p>{fallbackParagraph(entry)}</p>
      )}
    </article>
  );
}

/**
 * 一面の休載（当日の朝刊が無い日）。紙面の枠組みは保ったまま静かな朝を報じる。
 * 朝刊行の不在は「静かな夜」と「配達事故（cron失敗。翌日のバックフィルで自己修復）」を
 * 区別できないため、文言はどちらでも真になる「載らなかった」で組む
 */
export function LeadHoliday({ hasFavorites }: { hasFavorites: boolean }) {
  return (
    <article>
      <h2 className={styles.leadHd}>本日、一面に報じる新規リリースなし</h2>
      <p className={styles.leadSub}>静かな朝である</p>
      <div className={styles.kyusai}>
        {hasFavorites ? (
          '昨夜六時締めの朝刊に新しい信号は載らなかった。短信・相場・沈黙の各欄は平常どおり観測を続けている。'
        ) : (
          <>
            観測銘柄が未登録のため一面は休載。
            <Link href="/favorites">購読面</Link>から銘柄を登録すると、翌朝から紙面が組まれる。
          </>
        )}
      </div>
    </article>
  );
}
