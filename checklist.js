'use strict';
const ACCEPTANCE = [
  [
    'T01',
    '名簿取込',
    '00123、長い氏名、必須欠落、同一番号2行を試す。',
    '先頭ゼロ・氏名を保持。不正行番号を表示し全件未登録。既存番号は更新候補として確認。',
  ],
  [
    'T02',
    '出欠の保存',
    '全員出席→欠席2名・遅刻1名に変更→保存→再表示。',
    '区分・分数・理由が一致。保存失敗時には入力を保持。',
  ],
  [
    'T03',
    '出席率77.8%',
    '2026年9月1～30日でサンプル00001を集計。',
    '出席5、欠席1、遅刻3、公休1。D=9、換算7、77.8%、注意。',
  ],
  [
    'T04',
    '未入力',
    '欠席1件を未入力に訂正して集計する。',
    '暫定、未入力1件、率非表示。月次確定を拒否。',
  ],
  [
    'T05',
    '休講・補講・在籍期間',
    '休講、補講、退学適用日前後の授業を作成する。',
    '休講を除外、補講を算入、退学適用日以後は対象外。',
  ],
  [
    'T06',
    '遅刻の境界',
    '1分・15分・16分、0分、小数、区分と分数の矛盾を試す。',
    '1/15分は遅刻、16分は欠席。0分や矛盾した入力は拒否。',
  ],
  [
    'T07',
    '公休承認',
    '教員に切替→公休申請→教務に切替→承認/却下。',
    '承認は公休で分母除外。却下は欠席。承認待ち中の確定は不可。',
  ],
  [
    'T08',
    '帳票',
    'R01～R05のプレビュー・印刷と長い氏名を確認。',
    '日別・月別・学生別・科目別・履歴の条件一致、見出し繰返し。',
  ],
  [
    'T09',
    '保存版の競合',
    '同じHTMLを2タブで開いて同じ授業を編集し、順番に保存。',
    '同一ファイルでブラウザ保存が共有される環境では後保存を拒否。共有されない環境は未確認と記録。',
  ],
  [
    'T10',
    '担当・確定・解除',
    '教員の担当外入力、確定後訂正、理由付き解除・再確定を試す。',
    '担当外・確定後更新は拒否。解除理由と再発行版を保持。これは画面内の権限シミュレーション。',
  ],
  [
    'T11',
    'JSON保存・読込',
    'JSON保存→別フォルダのツールで読込→再表示。',
    '学生・授業・出欠・履歴・確定版と確認リストが一致。',
  ],
  [
    'T12',
    '動作環境・性能',
    'インターネットを切断し、index.htmlを直接開いて操作する。',
    '名簿取込・出欠・集計・印刷・JSON保存が利用可能。同時10名/LANサーバ性能は今回対象外。',
  ],
  [
    'T13',
    '境界値',
    '公休のみ、遅刻2回/3回、80%未満の注意表示を確認。',
    '公休のみは対象なし、遅刻2回は換算欠席0、3回は1。注意は丸め前の率で判定。',
  ],
  [
    'T14',
    'CSVと履修期間',
    '=から始まる氏名をCSV出力し、履修期間外の集計も確認。',
    'CSV数式の安全化、先頭ゼロを文字列で読込。履修外は分母・分子とも除外。',
  ],
];
function checklist() {
  const checks = D.checklist || {},
    done = ACCEPTANCE.filter(([id]) => checks[id]?.checked).length;
  $('#main').innerHTML =
    head(
      '要件の確認リスト',
      '要件書のT01～T14を参考に、学生自身の作成物と動作を比較できます。',
    ) +
    `<div class="card"><div class="actions"><span class="badge present">確認済み ${done} / ${ACCEPTANCE.length}</span><button id="printchecks">確認結果を印刷</button></div><p class="sub">チェックは自己記録です。自動合格判定ではありません。確認結果もJSONに含めて保存されます。</p>${table(
      ['ID・機能', '試す操作', '期待する結果', '確認済み', 'メモ'],
      ACCEPTANCE.map(([id, title, step, expected]) => [
        `<strong>${id}</strong><br>${E(title)}`,
        E(step),
        E(expected),
        `<input type="checkbox" data-check="${id}" ${checks[id]?.checked ? 'checked' : ''} aria-label="${id}を確認済みにする">`,
        `<textarea data-note="${id}" aria-label="${id}のメモ">${E(checks[id]?.note || '')}</textarea><button data-savecheck="${id}">記録</button>`,
      ]),
    )}</div>`;
  $$('[data-savecheck]').forEach(
    (b) =>
      (b.onclick = async () => {
        let id = b.dataset.savecheck;
        await run('checklist', {
          id,
          checked: $(`[data-check="${id}"]`).checked,
          note: $(`[data-note="${id}"]`).value,
          revision: D.revision,
        });
      }),
  );
  $('#printchecks').onclick = () => {
    const rows = ACCEPTANCE.map(([id, title, step, expected]) => [
      id,
      E(title),
      E(step),
      E(expected),
      checks[id]?.checked ? '確認済み' : '未確認',
      E(checks[id]?.note || ''),
    ]);
    reportHTML = printReport(
      '要件確認リスト',
      ['ID', '機能', '試す操作', '期待する結果', '結果', 'メモ'],
      rows,
      '自己確認記録',
    );
    const old = $('#main').innerHTML;
    $('#main').insertAdjacentHTML(
      'beforeend',
      '<section id="checkprint" class="report card">' + reportHTML + '</section>',
    );
    window.print();
    $('#checkprint').remove();
  };
}
