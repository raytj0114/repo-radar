import Link from 'next/link';
import styles from '@/components/features/paper/paper.module.css';
import type { DigestEntry } from '@/lib/digest';

/**
 * 縮刷版1号ぶんの目次（Issue #67 で要約全文の再掲をやめ、再発見の索引に組み替え）。
 * 1行目 = headline（銘柄面への太字リンク）+ 破壊的変更の朱札「破」、
 * 2行目 = fullName　tagName の細字。要約の全文は銘柄面のAI要約（永久キャッシュ）が持つ。
 * headline の無い旧世代はタグ名を見出しに立て（文体の変遷が紙面に残る）、
 * 2行目のタグ名は省いて重複を避ける。組みは銘柄面リリース履歴（ol.tanshin）と同じ語彙
 */
export function DigestEntryList({ entries }: { entries: DigestEntry[] }) {
  return (
    <ol className={styles.tanshin}>
      {entries.map((entry) => (
        <li key={`${entry.fullName}@${entry.tagName}`} className={styles.breakAll}>
          <p>
            <Link href={`/repos/${entry.owner}/${entry.repo}`}>
              <b>{entry.headline ?? entry.tagName}</b>
            </Link>
            {/* null は未判定なので札を出さない（一面 lead-article と同じ厳密判定） */}
            {entry.hasBreaking === true && (
              <>
                　<span className={styles.markShu}>破</span>
              </>
            )}
          </p>
          <p className={styles.fieldNote}>
            {entry.fullName}
            {entry.headline !== null && <>　{entry.tagName}</>}
          </p>
        </li>
      ))}
    </ol>
  );
}
