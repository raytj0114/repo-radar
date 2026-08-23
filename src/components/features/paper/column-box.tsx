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
 * 手記の休載。朝刊に記事があるのに手記が無い朝だけ出す —— 生成失敗・cron未達のほか、
 * 窓内リリースが全て本文なし（noteless）や見出しの無い要約だけで**素材が組めなかった朝**も
 * ここに倒れる（notelessのエントリでも朝刊には記事が載るため）。表示の一行は両者に通用する。
 * 当日リリースが0件の朝（= entriesが空）と購読ゼロの読者には欄ごと出さない
 * （一面が既に休載・御案内を報じている）。
 *
 * **朱の縦帯は立てない**（ユーザー裁定）。帯を原寸で立てたまま一行の休載を添えると、
 * 帯の丈だけ余白が残って欠落に見える。相場・沈黙の縮退（墨の看板 + .kyusai の一行）と
 * 同じ文法へ畳むことで、朱帯は手記が実在する朝だけ立つ標識になる。
 */
export function ColumnHoliday() {
  return (
    <div>
      <span className={styles.kanban}>観測手記</span>
      <p className={styles.kyusai}>本日の手記は休載。</p>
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
    <div className={`${styles.foldedColumn} ${styles.columnBody}`}>
      <span className={styles.kanban}>観測手記</span>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
