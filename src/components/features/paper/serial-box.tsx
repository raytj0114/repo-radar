import { toKanjiNumber } from '@/lib/format';
import styles from './paper.module.css';

/**
 * 連載「依存の系譜」（Issue #60）。一面の最下段、3px double罫（.serial）の下に組む欄。
 * どの回を刷るかは `pickSerialInstallment`（src/lib/repo-history.ts）が決め、
 * この部品は組版だけを受け持つ。
 *
 * 回数は**位取りの漢数字**（第百三十一回）。題字下の号数（第四一四号 = 字読みの
 * toKanjiDigits）とは意図的に別の型で、声の正典はモック02の「第百三十一回」。
 *
 * 手記（ColumnBox）と同じく**無署名・本文にリンクを張らない**。連載は全ユーザー横断の
 * お気に入りから書かれるため購読していない銘柄が主役になりうる——リンクを張ると
 * 購読台帳（自分ごとの索引）の顔になるので、「ガラス越しの景色」の格付けに留める。
 *
 * 次回予告（モックの .next-note「次回・◯◯」）は**初版では見送り**（編集裁定）。
 * 予告は紙面の「約束」になり、輪番は購読の増減で外れうる——外れた予告は捏造ではないが
 * 信用を割る。モックにある語彙を黙って落とさないための明示的な見送りであり、
 * 輪番の先頭が安定して読めるようになったら別Issueで検討する。
 */
export function SerialBox({
  installmentNumber,
  title,
  paragraphs,
}: {
  installmentNumber: number;
  title: string;
  paragraphs: string[];
}) {
  return (
    <div className={styles.serial}>
      <span className={styles.kanban}>連載</span>
      <h3 className={styles.smallHd}>
        依存の系譜　第{toKanjiNumber(installmentNumber)}回<small>{title}</small>
      </h3>
      <div className={styles.serialBody}>
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
    </div>
  );
}
