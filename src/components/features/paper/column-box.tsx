import styles from './paper.module.css';

/**
 * 観測手記（Issue #59）。一面の下段に、縦書きの朱帯を添えて組む欄。
 *
 * 記事（LeadArticle / SecondArticle）と違い**署名を出さない**。モックの手記は無署名で、
 * 天声人語・編集手帳といった実新聞のコラムも無署名が作法 —— 記事の「（観測員）」は記者の署名、
 * 手記は紙そのものの声、という区別がある（原則6「新聞の実作法 > モックの表層」）。
 *
 * 本文に**リンクを張らない**のも意図的。手記は全ユーザー横断の素材から書かれるため、
 * 購読していない銘柄名が載りうる。リンクを張ると購読台帳（自分ごとの索引）の顔になってしまうので、
 * 相場欄と同じ「ガラス越しの景色」の格付けに留める（docs/ARCHITECTURE.md 参照）。
 */
export function ColumnBox({ paragraphs }: { paragraphs: string[] }) {
  return (
    <div className={styles.columnBox}>
      <h3 className={styles.tate}>観測手記</h3>
      <div className={styles.columnBody}>
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
    </div>
  );
}

/**
 * 手記の休載。朝刊に記事があるのに手記が無い朝（生成失敗・cron未達）だけ出す。
 * 当日リリースが0件の朝と購読ゼロの読者には欄ごと出さない（一面が既に休載・御案内を報じている）。
 */
export function ColumnHoliday() {
  return (
    <div className={styles.columnBox}>
      <h3 className={styles.tate}>観測手記</h3>
      <div className={styles.columnBody}>
        <p className={styles.kyusai}>本日の手記は休載。</p>
      </div>
    </div>
  );
}

/**
 * 縮刷版に綴じる手記。**縦帯を出さず看板と本文だけに畳む** ——
 * 縮刷は意匠を畳むのが新聞の作法で（Issue #59 の編集長メモ）、
 * 「縮刷版の朱は合本行の▶と目次の破札だけ」という三色原則（#67）とも一致する。
 */
export function FoldedColumn({ paragraphs }: { paragraphs: string[] }) {
  return (
    <div className={styles.columnBody}>
      <span className={styles.kanban}>観測手記</span>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
