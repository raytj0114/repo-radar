import Link from 'next/link';
import type { DigestEntry } from '@/lib/digest';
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
 * 記事の末尾で解釈へ転じる合図（Issue #66）。◇は日本の新聞が記事の途中で話題を
 * 変えるときに置く区切りで、飾りなので読み上げからは外す
 */
function Kugiri() {
  return (
    <p className={styles.kugiri} aria-hidden="true">
      ◇
    </p>
  );
}

/** 記事の署名。解釈がある号は結びの中に、無い号は本文の最後に置く */
function Byline() {
  return <p className={styles.byline}>（観測員）</p>;
}

/**
 * 一面トップ。headline が無い旧キャッシュはタグ名を見出し代わりにする（Issue #31 注記）。
 * lede（前文）があればドロップキャップ付きの導入段落として組む。
 *
 * 最終行（解釈）は事実の後に一段だけ置く記事の着地点で、◇で区切ってから本文の一段として
 * 組む（Issue #57 は囲み引用にしたが、#66 で三度の実物比較の末に取り下げた）。
 * 囲みは出典を伴う引用の器で、実際の新聞も「誰かの発言」「見出しの付いた別稿」「要点欄」の
 * いずれかしか囲まない。自作の解釈行を囲むと、中段に置けば読みの流れを切り、末尾に置けば
 * 結論を宣言し、ダーシで署名すれば出典のない引用になる——器そのものが合っていなかった。
 * 囲みの語彙は生成物を引く銘柄面のAI要約（`——AI要約（タグ）`）に残す。
 * 署名は記事末の「（観測員）」に戻した（囲みが無ければ枠を指しているようには読めない）
 */
export function LeadArticle({ entry }: { entry: DigestEntry }) {
  const { paragraphs, interpretation } = composeLeadBody(entry.summary);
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
        {/* 結び（◇・解釈・署名）は段を跨がせない。◇は次の段落を導く合図なので、
            合図と本文が別の段に分かれると段の足元に飾りが一個浮くだけになる（3段組で実測） */}
        {interpretation !== null ? (
          <div className={styles.musubi}>
            <Kugiri />
            <p className={styles.kaishaku}>{interpretation}</p>
            <Byline />
          </div>
        ) : (
          entry.summary !== null && <Byline />
        )}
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
