'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)],
  E = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }),
  names = {
    unset: '未入力',
    present: '出席',
    absent: '欠席',
    late: '遅刻',
    pending: '公休承認待ち',
    excused: '公休',
  },
  states = { held: '実施', cancelled: '休講', makeup: '補講' };
let D,
  page = 'home',
  month = today().slice(0, 7),
  selected = '',
  draft = [],
  dirty = false,
  importData,
  restoreData,
  reportHTML = '',
  frozenReport = false;
function toast(s, error = false) {
  const el = $('#toast');
  el.textContent = s;
  el.style.display = 'block';
  el.style.background = error ? '#963e36' : '#123e45';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.style.display = 'none'), 6000);
}
async function api(path, b) {
  return LocalAPI.request(path, b);
}
async function load() {
  D = await api('state');
  if (D.me.mustChange) page = 'password';
  render();
}
const opts = (arr, value, label = 'name') =>
  arr
    .map(
      (x) =>
        `<option value="${E(x.id ?? x)}" ${(x.id ?? x) === value ? 'selected' : ''}>${E(x[label] ?? x)}</option>`,
    )
    .join('');
const cls = (id) => D.classes.find((c) => c.id === id)?.name || '―',
  sub = (id) => D.subjects.find((c) => c.id === id)?.name || '―',
  usr = (id) => D.users.find((c) => c.id === id)?.name || '―';
const badge = (s) => `<span class="badge ${E(s)}">${names[s] || E(s)}</span>`;
const elig = (s, l) =>
  s.periods.some(
    (p) => p.classId === l.classId && p.start <= l.date && (!p.end || p.end >= l.date),
  ) &&
  s.enrollments.some(
    (p) =>
      p.subjectId === l.subjectId && p.start <= l.date && (!p.end || p.end >= l.date),
  );
const locked = (day) => D.closures.some((c) => c.active && c.month === day.slice(0, 7));
function missing(l) {
  return D.students.filter(
    (s) =>
      elig(s, l) &&
      (!D.attendance[l.id]?.records[s.id] ||
        D.attendance[l.id].records[s.id].status === 'unset'),
  ).length;
}
function table(head, rows) {
  return `<div class="tablewrap"><table><thead><tr>${head.map((h) => `<th>${E(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((r) => `<tr>${r.map((c) => `<td>${c ?? ''}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="empty">該当するデータがありません</td></tr>`}</tbody></table></div>`;
}
const nav = [
  ['home', 'TOP画面'],
  ['calendar', '授業 カレンダー'],
  ['attendance', '出欠入力'],
  ['import', '名簿取込'],
  ['masters', 'マスタ設定'],
  ['reports', '集計・帳票'],
  ['admin', '承認・月次管理'],
  ['checklist', '要件の確認リスト'],
];
function render() {
  if (!D) return;
  $('#app').innerHTML =
    `<div class="shell"><aside><div class="brand">NKI Campus<small>LOCAL LEARNING EDITION</small></div><nav class="nav">${nav
      .filter(
        ([k]) =>
          !(['import', 'masters'].includes(k) && D.me.role !== 'admin') &&
          !(k === 'admin' && D.me.role === 'teacher'),
      )
      .map(
        ([k, v]) =>
          `<button data-nav="${k}" class="${page === k ? 'active' : ''}">${v}</button>`,
      )
      .join(
        '',
      )}</nav><div class="aside-foot">完全ローカル・学習確認版 v2.0<br>Produced by sazib mia>$00A9 2026 MIA SAZIB</div></aside><div><header class="topbar"><div>${E(D.school)}<br><small>HTMLを開くだけ・通信なし・学習用の動作確認</small></div><div>${E(D.me.name)} <span class="badge">${{ admin: '管理者', office: '教務', teacher: '教員' }[D.me.role]}</span> <label class="actorlabel">利用者を切替（権限の確認用）<select id="actors">${opts(
      D.users.filter((u) => u.active),
      D.me.id,
    )}</select></label></div></header><div class="local-banner noprint">学生向けの確認用ツールです。役割の切替は動作確認用で、実際の認証ではありません。<button id="quickjson">JSON保存</button><span id="storageindicator"></span></div><main id="main"></main></div></div>`;
  $$('[data-nav]').forEach((b) => (b.onclick = () => navigate(b.dataset.nav)));
  $('#actors').onchange = async (e) => {
    if (!leave()) {
      e.target.value = D.me.id;
      return;
    }
    await api('switch', { userId: e.target.value });
    page = 'home';
    await load();
  };
  $('#quickjson').onclick = async () => {
    try {
      download(
        'attendance-local-' + today() + '.json',
        JSON.stringify(await api('backup'), null, 2),
      );
      toast('JSONファイルを保存しました');
    } catch (e) {
      toast(e.message, true);
    }
  };
  $('#quickjson').disabled = D.me.role !== 'admin';
  $('#storageindicator').textContent = D.storageAvailable
    ? 'ブラウザ内保存 有効'
    : '一時保存のみ：終了前にJSON保存';
  (
    ({ home, calendar, attendance, import: imports, masters, reports, admin, checklist })[
      page
    ] || home
  )();
}
function leave() {
  if (dirty && !confirm('未保存の入力があります。画面を移動しますか？')) return false;
  dirty = false;
  return true;
}
function navigate(p) {
  if (!leave()) return;
  if (D.me.mustChange && p !== 'password')
    return toast('初回パスワードを変更してください', true);
  page = p;
  render();
}
function head(title, desc, action = '') {
  return `<div class="pagehead"><div><h1>${title}</h1><div class="sub">${desc}</div></div>${action}</div>`;
}
function lessonsTable(ls) {
  return table(
    ['日付・時限', 'クラス / 科目', '担当', '実施', '未入力', '操作'],
    ls
      .sort((a, b) => (a.date + a.period).localeCompare(b.date + b.period))
      .map((l) => [
        `${E(l.date)} / ${E(l.period)}`,
        `${E(l.className)}<br><strong>${E(l.subjectName)}</strong>`,
        E(l.teacherName),
        `<span class="badge">${states[l.state]}</span>`,
        l.state === 'cancelled'
          ? '―'
          : `<span class="${missing(l) ? 'danger' : ''}">${missing(l)}名</span>`,
        `<button data-lesson="${l.id}">出欠を開く</button>`,
      ]),
  );
}
function bindLessons() {
  $$('[data-lesson]').forEach(
    (b) =>
      (b.onclick = () => {
        if (!leave()) return;
        selected = b.dataset.lesson;
        page = 'attendance';
        render();
      }),
  );
}
function home() {
  const ls = D.lessons.filter((l) => l.date === today()),
    pending = Object.values(D.attendance).reduce(
      (n, a) => n + Object.values(a.records).filter((r) => r.status === 'pending').length,
      0,
    );
  $('#main').innerHTML =
    head(
      '今日の出欠管理',
      `${today()} ｜ 入力状況を確認して、授業の記録を始めましょう。`,
    ) +
    `<div class="stats">${[
      ['登録学生', D.students.length + ' 名'],
      ['本日の授業', ls.length + ' コマ'],
      [
        '未入力のある授業',
        D.lessons.filter(
          (l) => l.state !== 'cancelled' && l.date <= today() && missing(l),
        ).length + ' 件',
      ],
      ['公休の承認待ち', pending + ' 件'],
    ]
      .map(
        ([a, b]) => `<div class="card stat"><span>${a}</span><strong>${b}</strong></div>`,
      )
      .join(
        '',
      )}</div>${!D.classes.length ? `<div class="notice">はじめに「マスタ設定」でクラス・科目を登録し、「名簿取込」で学生を追加してください。練習用には同梱のサンプル名簿CSVを使用できます。${D.me.role === 'admin' ? '<div class="actions"><button id="demodata">練習データ30名を追加</button></div>' : ''}</div>` : ''}${D.backupError ? `<div class="notice error">自動バックアップ失敗：${E(D.backupError)}</div>` : ''}<div class="card"><h2>本日の授業</h2>${lessonsTable(ls)}</div><div class="grid2"><div class="card"><h2>記録のルール</h2><p>遅刻1～15分 → 遅刻 ／ 16分以上 → 欠席</p><p>出席換算数 ＝ 出席 ＋ 遅刻 $2212 floor（遅刻 ÷ 換算回数）</p><p class="sub">初期規則：遅刻3回で欠席1回相当。承認済み公休は分母から除外。未入力・承認待ちがある場合は暫定です。</p></div><div class="card"><h2>月次確定</h2>${
      D.closures.length
        ? D.closures
            .slice(-5)
            .reverse()
            .map(
              (c) =>
                `<p>${E(c.month)} <span class="badge ${c.active ? 'present' : 'late'}">${c.active ? '確定' : '解除済み'} v${c.version}</span></p>`,
            )
            .join('')
        : '<p class="sub">確定済みの月はありません。</p>'
    }<p class="sub">翌月5日以降、教務が確認して確定します。</p></div></div>`;
  bindLessons();
  if ($('#demodata'))
    $('#demodata').onclick = () => {
      if (
        confirm(
          '練習用の学生30名・授業11コマを追加しますか？ 実データ用の環境とは分けて使用してください。',
        )
      )
        run('demo', { revision: D.revision });
    };
}
function calendar() {
  let y = +month.slice(0, 4),
    m = +month.slice(5),
    first = new Date(y, m - 1, 1).getDay(),
    days = new Date(y, m, 0).getDate();
  $('#main').innerHTML =
    head(
      'カレンダー・授業',
      '授業日を選択して出欠入力へ。通常授業・補講・休講を管理します。',
    ) +
    `<div class="card"><div class="actions"><button id="prev">← 前月</button><input id="month" type="month" value="${month}"><button id="next">翌月 →</button><span class="badge">${D.closures.some((c) => c.month === month && c.active) ? '月次確定済み' : '未確定'}</span></div><div class="calwrap"><div class="calendar">${['日', '月', '火', '水', '木', '金', '土'].map((x) => `<div class="weekday">${x}</div>`).join('')}${Array.from({ length: first }, () => '<div class="day blank"></div>').join('')}${Array.from(
      { length: days },
      (_, i) => {
        let date = month + '-' + String(i + 1).padStart(2, '0');
        return `<div class="day ${date === today() ? 'today' : ''}"><strong>${i + 1}</strong>${D.holidays
          .filter((h) => h.date === date)
          .map(
            (h) =>
              `<small>${E(h.name)}${h.classId ? ' / ' + E(cls(h.classId)) : ''}</small>`,
          )
          .join('')}${D.lessons
          .filter((l) => l.date === date)
          .map(
            (l) =>
              `<button data-lesson="${l.id}">${E(l.period)} ${E(l.className)}<br>${E(l.subjectName)} ${l.state === 'cancelled' ? '[休講]' : l.state === 'makeup' ? '[補講]' : ''}</button>`,
          )
          .join('')}</div>`;
      },
    ).join(
      '',
    )}</div></div></div><div class="card"><h2>授業の登録・変更</h2><p class="sub">連続2コマはそれぞれ登録します。同じクラス・同じ日時の重複は登録できません。</p><form id="lessonform" class="formgrid"><label>変更する授業<select name="id"><option value="">新規登録</option>${D.lessons.map((l) => `<option value="${l.id}">${E(l.date + ' ' + l.period + ' ' + l.className + ' ' + l.subjectName)}</option>`).join('')}</select></label><label>日付<input type="date" name="date" value="${today()}" required></label><label>時限<select name="period">${opts(D.periods)}</select></label><label>クラス<select name="classId" required>${opts(D.classes)}</select></label><label>科目<select name="subjectId" required>${opts(D.subjects)}</select></label><label>担当者<select name="teacherId">${opts(
      D.users.filter((u) => u.active && (D.me.role !== 'teacher' || u.id === D.me.id)),
      D.me.id,
    )}</select></label><label>実施区分<select name="state"><option value="held">実施</option><option value="makeup">補講</option><option value="cancelled">休講</option></select></label><label>変更理由<input name="reason" placeholder="変更時は必須"></label><button class="primary">授業を保存</button></form></div>`;
  $('#month').onchange = (e) => {
    month = e.target.value;
    calendar();
  };
  for (const [id, add] of [
    ['prev', -1],
    ['next', 1],
  ])
    $('#' + id).onclick = () => {
      let d = new Date(y, m - 1 + add, 1);
      month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      calendar();
    };
  const f = $('#lessonform');
  f.elements.id.onchange = () => {
    const l = D.lessons.find((l) => l.id === f.elements.id.value);
    if (l)
      for (const k of ['date', 'period', 'classId', 'subjectId', 'teacherId', 'state'])
        f.elements[k].value = l[k];
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    let value = Object.fromEntries(new FormData(f));
    await run('lesson', { value, reason: value.reason, revision: D.revision });
  };
  bindLessons();
}
function attendance() {
  const ls = D.lessons
    .slice()
    .sort((a, b) => (b.date + b.period).localeCompare(a.date + a.period));
  if (!ls.some((l) => l.id === selected)) selected = ls[0]?.id || '';
  const l = ls.find((l) => l.id === selected);
  $('#main').innerHTML =
    head('出欠入力', '一括で出席を設定し、欠席・遅刻を個別に修正して保存します。') +
    `<div class="card noprint"><label>授業<select id="lessonpick"><option value="">授業を選択</option>${ls.map((x) => `<option value="${x.id}" ${x.id === selected ? 'selected' : ''}>${E(x.date + ' ' + x.period + ' ／ ' + x.className + ' ／ ' + x.subjectName + ' ／ ' + x.teacherName)}</option>`).join('')}</select></label></div><div id="attendancebody"></div>`;
  $('#lessonpick').onchange = (e) => {
    if (!leave()) {
      e.target.value = selected;
      return;
    }
    selected = e.target.value;
    attendance();
  };
  if (!l)
    return ($('#attendancebody').innerHTML =
      '<div class="card empty">先にカレンダーで授業を登録してください。</div>');
  const saved = D.attendance[l.id],
    disabled =
      locked(l.date) ||
      l.state === 'cancelled' ||
      (D.me.role === 'teacher' && l.teacherId !== D.me.id && !D.teacherEditOthers);
  draft = D.students
    .filter((s) => elig(s, l))
    .sort((a, b) => a.number.localeCompare(b.number))
    .map((s) => ({
      studentId: s.id,
      ...(saved?.records[s.id] || { status: 'unset', minutes: null, reason: '' }),
    }));
  $('#attendancebody').innerHTML =
    `${disabled ? '<div class="notice">この授業は閲覧のみです（確定済み・休講・担当外）。</div>' : ''}<div class="card"><div class="actions"><span class="badge">${E(l.date + ' ' + l.period)}</span><strong>${E(l.subjectName)}</strong><span>${E(l.className)} / ${draft.length}名</span><span class="sub">保存版 ${saved?.version || 0}</span></div><div class="actions noprint"><button id="allpresent" ${disabled ? 'disabled' : ''}>全員を出席にする</button><button id="reload">再読込</button><span id="dirty" class="sub">${saved ? '保存済み：' + E(new Date(saved.updatedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })) : '未保存・全員未入力'}</span></div><div class="tablewrap"><table class="attendance"><thead><tr><th>学籍番号</th><th>氏名</th><th>出欠区分</th><th>遅刻分数</th><th>理由・備考</th></tr></thead><tbody>${draft
      .map((r, i) => {
        const s = D.students.find((s) => s.id === r.studentId);
        return `<tr><td>${E(s.number)}</td><td class="name">${E(s.name)}</td><td><select data-row="${i}" data-key="status" ${disabled ? 'disabled' : ''}>${Object.entries(
          names,
        )
          .filter(([k]) => k !== 'excused' || r.status === 'excused')
          .map(
            ([k, v]) =>
              `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`,
          )
          .join(
            '',
          )}</select></td><td><input data-row="${i}" data-key="minutes" type="number" min="0" max="1440" step="1" value="${r.minutes ?? ''}" ${disabled ? 'disabled' : ''}></td><td><input data-row="${i}" data-key="reason" value="${E(r.reason)}" ${disabled ? 'disabled' : ''}></td></tr>`;
      })
      .join(
        '',
      )}</tbody></table></div></div><div class="savebar noprint"><input id="correction" placeholder="${saved ? '訂正理由（必須）' : '初回保存のメモ（任意）'}"><button class="primary" id="saveattendance" ${disabled ? 'disabled' : ''}>出欠を保存</button></div><p class="sub noprint">公休は「公休承認待ち」を選び理由を入力。承認は教務が行います。遅刻16分以上は保存時に欠席へ変換します。</p>`;
  $$('[data-row]').forEach(
    (el) =>
      (el.oninput = () => {
        const r = draft[+el.dataset.row];
        r[el.dataset.key] = el.value;
        if (el.dataset.key === 'status') {
          r.minutes = el.value === 'present' ? 0 : null;
          $(`[data-row="${el.dataset.row}"][data-key="minutes"]`).value = r.minutes ?? '';
        }
        dirty = true;
        $('#dirty').textContent = '未保存の変更があります';
      }),
  );
  $('#allpresent').onclick = () => {
    for (let i = 0; i < draft.length; i++) {
      draft[i].status = 'present';
      draft[i].minutes = 0;
      draft[i].reason = '';
      $(`[data-row="${i}"][data-key="status"]`).value = 'present';
      $(`[data-row="${i}"][data-key="minutes"]`).value = 0;
      $(`[data-row="${i}"][data-key="reason"]`).value = '';
    }
    dirty = true;
    $('#dirty').textContent = '未保存：全員出席を設定しました';
  };
  $('#reload').onclick = () => {
    if (leave()) load().catch((e) => toast(e.message, true));
  };
  $('#saveattendance').onclick = async () => {
    try {
      await api('attendance', {
        lessonId: l.id,
        version: saved?.version || 0,
        records: draft,
        reason: $('#correction').value,
      });
      dirty = false;
      toast('出欠を保存しました。授業の最後にJSON保存してください');
      await load();
    } catch (e) {
      $('#dirty').textContent = '保存できませんでした。入力内容は保持しています。';
      toast(e.message, true);
    }
  };
}
async function run(path, b) {
  try {
    await api(path, b);
    toast('保存しました');
    await load();
    return true;
  } catch (e) {
    toast(e.message, true);
    return false;
  }
}
function masters() {
  $('#main').innerHTML =
    head('マスタ設定', '識別子を保持して管理します。退学後も過去の出欠は残ります。') +
    `<div class="notice">新規学生は登録時点の全科目を履修登録します。科目追加後は「履修期間」で学生ごとに追加してください。在籍終了日・履修終了日は当日を含み、休学・退学・除籍の適用日は対象外となります。</div>${masterForm(
      'classes',
      'クラス',
      [
        ['name', 'クラス名'],
        ['year', '年度', 'number', '2026'],
      ],
    )}${table(
      ['クラス', '年度'],
      D.classes.map((c) => [E(c.name), E(c.year)]),
    )}${masterForm('subjects', '科目', [
      ['code', '科目コード'],
      ['name', '科目名'],
      ['start', '開講開始', 'date', today().slice(0, 4) + '-04-01'],
      ['end', '開講終了（任意）', 'date', ''],
    ])}${table(
      ['科目コード', '科目名', '開講期間'],
      D.subjects.map((s) => [E(s.code), E(s.name), E(s.start + ' ～ ' + (s.end || ''))]),
    )}${masterForm('students', '学生の個別登録', [
      ['number', '学籍番号'],
      ['name', '氏名'],
      ['kana', '氏名カナ（任意）'],
      ['classId', 'クラス', 'class'],
      ['start', '在籍開始', 'date', today().slice(0, 4) + '-04-01'],
    ])}<div class="card"><h2>登録学生・在籍履歴</h2>${table(
      ['学籍番号', '氏名', '状態', 'クラス所属期間', '履修'],
      D.students.map((s) => [
        E(s.number),
        E(s.name),
        E(s.status),
        s.periods
          .map((p) => E(cls(p.classId) + ' ' + p.start + ' ～ ' + (p.end || '継続')))
          .join('<br>'),
        s.enrollments
          .map((p) => E(sub(p.subjectId) + ' ' + p.start + ' ～ ' + (p.end || '継続')))
          .join('<br>'),
      ]),
    )}</div>${masterForm('status', '学生の状態・クラス変更', [
      ['id', '学生', 'student'],
      ['status', '変更後の状態', 'status'],
      ['date', '適用日', 'date', today()],
      ['classId', '在籍再開先のクラス', 'class'],
      ['reason', '変更理由'],
    ])}${masterForm('enrollment', '履修期間の追加', [
      ['studentId', '学生', 'student'],
      ['subjectId', '科目', 'subject'],
      ['start', '開始日', 'date', today()],
      ['end', '終了日（任意）', 'date', ''],
      ['reason', '追加理由'],
    ])}${masterForm('enrollmentEnd', '履修終了日の設定', [
      ['studentId', '学生', 'student'],
      ['enrollmentId', '履修（学生番号も確認）', 'enrollment'],
      ['end', '履修終了日（当日を含む）', 'date', today()],
      ['reason', '変更理由'],
    ])}${masterForm('holidays', '休日登録', [
      ['date', '日付', 'date', today()],
      ['name', '休日名'],
      ['classId', '対象クラス（空欄は全校）', 'allclass'],
    ])}${table(
      ['休日', '名称', '対象'],
      D.holidays.map((h) => [
        E(h.date),
        E(h.name),
        h.classId ? E(cls(h.classId)) : '全校',
      ]),
    )}${masterForm('users', '利用者', [
      ['login', 'ログイン名'],
      ['name', '氏名'],
      ['role', '役割', 'role'],
    ])}<div class="card"><h2>利用者・担当クラス</h2>${D.users
      .map(
        (u) =>
          `<form class="useredit formgrid" data-user="${u.id}"><strong>${E(u.name)} / ${E(u.login)}</strong><label>役割<select name="role">${opts(
            [
              { id: 'admin', name: '管理者' },
              { id: 'office', name: '教務' },
              { id: 'teacher', name: '教員' },
            ],
            u.role,
          )}</select></label><label>有効<select name="active"><option value="true">有効</option><option value="false" ${!u.active ? 'selected' : ''}>停止</option></select></label><label>担当クラス（複数選択）<select name="classes" multiple>${D.classes.map((c) => `<option value="${c.id}" ${u.classes.includes(c.id) ? 'selected' : ''}>${E(c.name)}</option>`).join('')}</select></label><label>変更理由<input name="reason" required></label><button>更新</button></form>`,
      )
      .join(
        '<hr>',
      )}</div><div class="card"><h2>学校・運用設定</h2><form id="settings" class="formgrid"><label>学校名<input name="school" value="${E(D.school)}" required></label><label>時限（カンマ区切り）<input name="periods" value="${E(D.periods.join(','))}" required></label><label>教員の担当外授業編集<select name="teacherEditOthers"><option value="false">許可しない</option><option value="true" ${D.teacherEditOthers ? 'selected' : ''}>許可する（閲覧可能範囲）</option></select></label><button class="primary">設定を保存</button></form></div>${masterForm(
      'rule',
      '集計規則の追加',
      [
        ['start', '適用開始日', 'date', today()],
        ['lateEvery', '遅刻何回で換算欠席1回', 'number', '3'],
        ['reason', '追加理由'],
      ],
    )}<div class="card">${table(
      ['規則版', '適用開始', '遅刻換算'],
      D.rules.map((r) => [E(r.id), E(r.start), r.lateEvery + '回で1回']),
    )}<p class="sub">規則の切替日で集計を分け、遅刻の余りは規則間で繰り越しません。確定済み期間に影響する変更は拒否します。</p></div>`;
  $$('.masterform').forEach((f) => {
    let select = f.querySelector('[name=id].editpick');
    if (select)
      select.onchange = () => {
        let old = D[f.dataset.kind].find((x) => x.id === select.value);
        for (const el of f.elements)
          if (
            old &&
            el.name &&
            el.name !== 'id' &&
            el.name !== 'reason' &&
            el.name in old
          )
            el.value = old[el.name];
      };
    f.onsubmit = async (e) => {
      e.preventDefault();
      let value = Object.fromEntries(new FormData(f));
      await run('master', {
        kind: f.dataset.kind,
        value,
        reason: value.reason,
        revision: D.revision,
      });
    };
  });
  $$('.useredit').forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault();
        let old = D.users.find((u) => u.id === f.dataset.user),
          b = Object.fromEntries(new FormData(f));
        await run('master', {
          kind: 'users',
          value: {
            ...old,
            ...b,
            active: b.active === 'true',
            classes: [...f.elements.classes.selectedOptions].map((o) => o.value),
          },
          reason: b.reason,
          revision: D.revision,
        });
      }),
  );
  $('#settings').onsubmit = async (e) => {
    e.preventDefault();
    let v = Object.fromEntries(new FormData(e.target));
    v.periods = v.periods
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    v.teacherEditOthers = v.teacherEditOthers === 'true';
    await run('master', { kind: 'settings', value: v, revision: D.revision });
  };
}
function masterForm(kind, title, fields) {
  return `<div class="card"><h2>${title}</h2><form class="masterform formgrid" data-kind="${kind}">${['classes', 'subjects'].includes(kind) ? `<label>編集対象<select name="id" class="editpick"><option value="">新規登録</option>${opts(D[kind])}</select></label>` : ''}${fields
    .map(
      ([key, label, type = 'text', value = '']) =>
        `<label>${E(label)}${
          [
            'class',
            'allclass',
            'subject',
            'student',
            'enrollment',
            'role',
            'status',
          ].includes(type)
            ? `<select name="${key}">${type === 'allclass' ? '<option value="">全校</option>' : ''}${opts(
                type === 'class' || type === 'allclass'
                  ? D.classes
                  : type === 'subject'
                    ? D.subjects
                    : type === 'student'
                      ? D.students.map((s) => ({
                          id: s.id,
                          name: s.number + ' ' + s.name,
                        }))
                      : type === 'enrollment'
                        ? D.students.flatMap((s) =>
                            s.enrollments.map((e) => ({
                              id: e.id,
                              name:
                                s.number +
                                ' ' +
                                sub(e.subjectId) +
                                ' ' +
                                e.start +
                                '～' +
                                (e.end || '継続'),
                            })),
                          )
                        : type === 'role'
                          ? [
                              { id: 'teacher', name: '教員' },
                              { id: 'office', name: '教務' },
                              { id: 'admin', name: '管理者' },
                            ]
                          : ['在籍', '休学', '退学', '除籍'],
              )}</select>`
            : `<input name="${key}" type="${type}" value="${E(value)}" ${!label.includes('任意') && key !== 'reason' ? 'required' : ''}>`
        }</label>`,
    )
    .join(
      '',
    )}${['classes', 'subjects'].includes(kind) ? '<label>変更理由（変更時必須）<input name="reason"></label>' : ''}<button class="primary">保存</button></form></div>`;
}
function imports() {
  $('#main').innerHTML =
    head('名簿取込', 'CSV・XLSXから、列を確認して登録します。') +
    `<div class="notice">必須：学籍番号・氏名・クラス。CSVはUTF-8で保存してください。学籍番号は文字列として保持します。旧形式XLSはExcelでXLSXまたはCSVに保存し直してください。</div><div class="card"><h2>1. ファイルを選択</h2><input id="rosterfile" type="file" accept=".csv,.xlsx"><div id="mapping"></div></div><div id="preview"></div>`;
  $('#rosterfile').onchange = async (e) => {
    let f = e.target.files[0];
    if (!f) return;
    try {
      if (f.size > 12e6) throw Error('上限12MBです');
      let bytes = new Uint8Array(await f.arrayBuffer()),
        s = '';
      for (let i = 0; i < bytes.length; i += 8192)
        s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      importData = await api('file', { name: f.name, base64: btoa(s) });
      $('#mapping').innerHTML =
        `<div class="formgrid actions"><label>シート<select id="sheet">${importData.sheets.map((s, i) => `<option value="${i}">${E(s.name)}</option>`).join('')}</select></label><label>見出し行<input id="headerrow" type="number" min="1" value="1"></label><label>在籍開始・変更適用日<input id="importstart" type="date" value="${today().slice(0, 4)}-04-01"></label></div><div id="columns" class="formgrid"></div><p class="sub">状態・適用日は取込後「マスタ設定」で登録します。Excelの日付はYYYY-MM-DDの文字列で用意してください。</p><button id="previewbutton" class="primary">2. 取込内容を確認</button>`;
      const mapping = () => {
        const rows = importData.sheets[+$('#sheet').value].rows,
          header = rows[+$('#headerrow').value - 1] || [];
        $('#columns').innerHTML = [
          ['number', '学籍番号'],
          ['name', '氏名'],
          ['classId', 'クラス'],
          ['kana', 'カナ（任意）'],
        ]
          .map(([k, n]) => {
            let ix = header.findIndex((s) =>
              k === 'number'
                ? /学籍|番号/.test(s)
                : k === 'name'
                  ? /^(氏名|名前|name)$/i.test(s)
                  : k === 'classId'
                    ? /クラス|class/i.test(s)
                    : /カナ/.test(s),
            );
            return `<label>${n}<select data-map="${k}"><option value="">選択してください</option>${header.map((h, i) => `<option value="${i}" ${i === ix ? 'selected' : ''}>列${i + 1}：${E(h)}</option>`).join('')}</select></label>`;
          })
          .join('');
        $('#preview').innerHTML = '';
      };
      $('#sheet').onchange = mapping;
      $('#headerrow').onchange = mapping;
      mapping();
      $('#previewbutton').onclick = async () => {
        try {
          let map = Object.fromEntries(
            $$('[data-map]').map((s) => [s.dataset.map, s.value]),
          );
          if (['number', 'name', 'classId'].some((k) => map[k] === ''))
            throw Error('必須列をすべて指定してください');
          let keys = ['number', 'name', 'classId'].map((k) => map[k]);
          if (new Set(keys).size !== 3) throw Error('必須列は別々の列を指定してください');
          const header = +$('#headerrow').value;
          const b = {
            mapping: map,
            rows: importData.sheets[+$('#sheet').value].rows.slice(header),
            header,
            start: $('#importstart').value,
          };
          let p = await api('import-preview', b);
          $('#preview').innerHTML =
            `<div class="card"><h2>3. 確認して登録</h2>${p.errors.length ? `<div class="notice error">エラーがあるため全件未登録です。<br>${p.errors.map((e) => `${e.line}行：${E(e.message)}`).join('<br>')}</div>` : `<p>新規 ${p.candidates.filter((r) => r.action === 'new').length}名 ／ 更新 ${p.candidates.filter((r) => r.action === 'update').length}名</p>`}${table(
              ['除外', '行', '新規/更新', '学籍番号', '氏名', 'クラス', '更新前'],
              p.candidates.map((r) => [
                `<input type="checkbox" data-exclude="${E(r.number)}" aria-label="${E(r.number)}を除外">`,
                r.line,
                r.action === 'new' ? '新規' : '更新',
                E(r.number),
                E(r.name),
                E(r.className),
                r.before ? E(r.before.name + ' / ' + r.before.className) : '―',
              ]),
            )}<label>更新理由（更新がある場合必須）<input id="importreason"></label><div class="actions"><button id="commitimport" class="primary" ${p.errors.length ? 'disabled' : ''}>確認した内容で登録</button></div></div>`;
          $('#commitimport').onclick = async () => {
            if (!confirm('表示内容を登録しますか？')) return;
            await run('import', {
              ...b,
              revision: D.revision,
              reason: $('#importreason').value,
              exclude: $$('[data-exclude]:checked').map((c) => c.dataset.exclude),
            });
          };
        } catch (e) {
          toast(e.message, true);
        }
      };
    } catch (e) {
      toast(e.message, true);
    }
  };
}
function reportFooter(i, n, rule, final) {
  return `<div class="reportfoot"><span>Produced by Yoshihiro Shimizu ｜ 規則 ${E(rule)} ｜ ${E(final)}</span><span>${i} / ${n} ページ</span></div>`;
}
function printReport(title, headers, rows, meta = '', portrait = false) {
  const chunks = [];
  for (let i = 0; i < rows.length; i += 22) chunks.push(rows.slice(i, i + 22));
  if (!chunks.length) chunks.push([]);
  const final = frozenReport ? '確定当時の保存版' : '現時点の集計（未確定期間を含む）';
  return chunks
    .map(
      (chunk, i) =>
        `<div class="report-page"><div class="reporthead"><div class="sub">${E(D.school)}</div><h2>${E(title)}</h2><div>${E(meta)}</div><small>出力日時：${E(new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }))}</small></div>${table(headers, chunk)}${reportFooter(i + 1, chunks.length, D.rules.map((r) => r.id).join('/'), final)}</div>`,
    )
    .join('');
}
function summaryTable(rows) {
  return table(
    [
      '学籍番号',
      '氏名',
      '科目',
      '出席',
      '欠席',
      '遅刻',
      '公休',
      '承認待ち',
      '未入力',
      '対象数 D',
      '出席率',
    ],
    rows.map((r) => [
      E(r.number),
      E(r.name),
      E(r.subject),
      r.present,
      r.absent,
      r.late,
      r.excused,
      r.pending,
      r.unset,
      r.denominator,
      rateCell(r),
    ]),
  );
}
function rateCell(r) {
  return r.provisional
    ? '<span class="badge pending">暫定・率非表示</span>'
    : r.rate === null
      ? '対象なし'
      : `<span class="badge ${r.warning ? 'warn' : 'present'}">${r.rate.toFixed(1)}%${r.warning ? ' 注意' : ''}</span>`;
}
function download(name, text, type = 'application/json') {
  let a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([text], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csv(rows) {
  return (
    '\ufeff' +
    rows
      .map((r) =>
        r
          .map(
            (v) =>
              '"' +
              String(v ?? '')
                .replace(/^\s*[=+\-@]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(','),
      )
      .join('\r\n')
  );
}
function reports() {
  $('#main').innerHTML =
    head(
      '集計・帳票',
      '条件を指定して、日別・月別・学生別・科目別・訂正履歴を作成します。',
    ) +
    `<section class="card noprint"><form id="reportfilter" class="formgrid"><label>帳票<select name="type"><option value="subject">R04 科目別集計</option><option value="daily">R01 日別出席簿</option><option value="monthly">R02 月別出席一覧</option><option value="student">R03 学生別出席状況</option><option value="audit">R05 訂正履歴</option></select></label><label>開始日<input type="date" name="from" value="${month}-01" required></label><label>終了日<input type="date" name="to" value="${month}-${new Date(+month.slice(0, 4), +month.slice(5), 0).getDate()}" required></label><label>クラス<select name="classId"><option value="">すべて</option>${opts(D.classes)}</select></label><label>科目<select name="subjectId"><option value="">すべて</option>${opts(D.subjects)}</select></label><label>学生<select name="studentId"><option value="">すべて</option>${opts(D.students.map((s) => ({ id: s.id, name: s.number + ' ' + s.name })))}</select></label><label>時限（日別）<select name="period"><option value="">すべて</option>${opts(D.periods)}</select></label><label>操作者（履歴）<select name="userId"><option value="">すべて</option>${opts(D.users)}</select></label><button class="primary">集計・プレビュー</button></form><div class="actions"><button id="printreport">印刷・PDF保存</button><button id="csvreport">CSV保存</button><label>用紙<select id="papersize"><option value="A4 landscape">A4 横</option><option value="A4 portrait">A4 縦</option><option value="A3 landscape">A3 横</option></select></label></div><p class="sub">遅刻換算は学生・科目・指定期間ごとに行います。80%未満の注意は丸め前の値で判定します。CSVの学籍番号は、Excelの「テキスト/CSVから」で列を文字列に指定して読込んでください。</p></section><section id="reportout" class="report card"><div class="empty">条件を指定して集計してください。</div></section>`;
  let csvRows = [];
  $('#reportfilter').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.from > f.to) return toast('日付の前後を確認してください', true);
    try {
      frozenReport = false;
      let rows = await api('summary?' + new URLSearchParams(f));
      let lessons = D.lessons
        .filter(
          (l) =>
            l.date >= f.from &&
            l.date <= f.to &&
            (!f.classId || f.classId === l.classId) &&
            (!f.subjectId || f.subjectId === l.subjectId) &&
            (!f.period || f.period === l.period),
        )
        .sort((a, b) => (a.date + a.period).localeCompare(b.date + b.period));
      const meta = `${f.from} ～ ${f.to} ｜ クラス：${f.classId ? cls(f.classId) : 'すべて'} ｜ 科目：${f.subjectId ? sub(f.subjectId) : 'すべて'}${f.period ? ' ｜ ' + f.period : ''}`;
      let title = '',
        headers = [],
        htmlrows = [];
      if (['subject', 'student'].includes(f.type)) {
        if (f.type === 'student' && !f.studentId)
          return toast('学生別帳票は学生を1名選択してください', true);
        title = f.type === 'student' ? '学生別出席状況' : '科目別集計';
        headers = [
          '学籍番号',
          '氏名',
          '科目',
          '出席',
          '欠席',
          '遅刻',
          '公休',
          '承認待ち',
          '未入力',
          'D',
          '出席率',
        ];
        htmlrows = rows.map((r) => [
          E(r.number),
          E(r.name),
          E(r.subject),
          r.present,
          r.absent,
          r.late,
          r.excused,
          r.pending,
          r.unset,
          r.denominator,
          rateCell(r),
        ]);
        csvRows = [
          headers,
          ...rows.map((r) => [
            r.number,
            r.name,
            r.subject,
            r.present,
            r.absent,
            r.late,
            r.excused,
            r.pending,
            r.unset,
            r.denominator,
            r.provisional ? '暫定' : (r.rate ?? '対象なし'),
          ]),
        ];
        reportHTML = printReport(title, headers, htmlrows, meta);
      } else if (f.type === 'daily') {
        title = '日別出席簿';
        headers = [
          '日付',
          '時限',
          'クラス',
          '科目',
          '担当',
          '学籍番号',
          '氏名',
          '区分',
          '分数',
          '理由',
        ];
        let raw = [];
        for (const l of lessons) {
          for (const s of D.students.filter(
            (s) => (!f.studentId || s.id === f.studentId) && elig(s, l),
          )) {
            const a = D.attendance[l.id]?.records[s.id] || { status: 'unset' };
            raw.push([
              l.date,
              l.period,
              l.className,
              l.subjectName,
              l.teacherName,
              s.number,
              s.name,
              l.state === 'cancelled' ? '休講' : names[a.status],
              a.minutes ?? '',
              a.reason || '',
            ]);
          }
        }
        csvRows = [headers, ...raw];
        reportHTML = printReport(
          title,
          headers,
          raw.map((r) => r.map(E)),
          meta + ' ｜ 未入力 ' + raw.filter((r) => r[7] === '未入力').length + '件',
        );
      } else if (f.type === 'monthly') {
        if (f.from.slice(0, 7) !== f.to.slice(0, 7))
          return toast('月別一覧は同じ月の範囲を指定してください', true);
        title = '月別出席一覧';
        lessons = lessons.filter((l) => l.state !== 'cancelled');
        let students = D.students.filter(
            (s) =>
              (!f.studentId || s.id === f.studentId) && lessons.some((l) => elig(s, l)),
          ),
          chunks = [];
        for (let i = 0; i < lessons.length; i += 8) chunks.push(lessons.slice(i, i + 8));
        if (!chunks.length) chunks.push([]);
        let rawAll = students.map((s) => [
          s.number,
          s.name,
          ...lessons.map((l) =>
            elig(s, l)
              ? names[D.attendance[l.id]?.records[s.id]?.status || 'unset']
              : '対象外',
          ),
        ]);
        csvRows = [
          [
            '学籍番号',
            '氏名',
            ...lessons.map((l) => l.date + ' ' + l.period + ' ' + l.subjectName),
          ],
          ...rawAll,
        ];
        reportHTML = chunks
          .map((chunk, j) => {
            const h = [
              '学籍番号',
              '氏名',
              ...chunk.map((l) => l.date.slice(5) + ' ' + l.period + ' ' + l.subjectName),
              '科目別 出席/欠席/遅刻/公休/未入力・率',
            ];
            let rr = students.map((s) => [
              E(s.number),
              E(s.name),
              ...chunk.map((l) =>
                elig(s, l)
                  ? badge(D.attendance[l.id]?.records[s.id]?.status || 'unset')
                  : '―',
              ),
              rows
                .filter((r) => r.studentId === s.id)
                .map(
                  (r) =>
                    `${E(r.subject)} ${r.present}/${r.absent}/${r.late}/${r.excused}/${r.unset} ${rateCell(r)}`,
                )
                .join('<br>'),
            ]);
            return printReport(
              title,
              h,
              rr,
              meta + ' ｜ 授業列分割 ' + (j + 1) + '/' + chunks.length,
            );
          })
          .join('');
      } else {
        title = '訂正履歴';
        headers = ['日時', '操作者', '変更対象', '変更前', '変更後', '理由'];
        let audits = D.audit.filter(
          (a) =>
            a.time.slice(0, 10) >= f.from &&
            a.time.slice(0, 10) <= f.to &&
            (!f.userId || a.userId === f.userId) &&
            ((!f.classId && !f.subjectId && !f.period) ||
              lessons.some((l) => l.id === a.target)) &&
            (!f.studentId ||
              a.before?.studentId === f.studentId ||
              a.after?.studentId === f.studentId ||
              a.target === f.studentId),
        );
        const raw = audits.map((a) => [
          new Date(a.time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }),
          a.user,
          a.type,
          JSON.stringify(a.before),
          JSON.stringify(a.after),
          a.reason,
        ]);
        csvRows = [headers, ...raw];
        reportHTML = printReport(
          title,
          headers,
          raw.map((r) => r.map(E)),
          meta,
        );
      }
      {
        let i = 0,
          total = (reportHTML.match(/<span>\d+ \/ \d+ ページ<\/span>/g) || []).length;
        reportHTML = reportHTML.replace(
          /<span>\d+ \/ \d+ ページ<\/span>/g,
          () => '<span>' + ++i + ' / ' + total + ' ページ</span>',
        );
      }
      $('#reportout').innerHTML = reportHTML;
      $('#papersize').value = f.type === 'student' ? 'A4 portrait' : 'A4 landscape';
    } catch (e) {
      toast(e.message, true);
    }
  };
  $('#printreport').onclick = () => {
    if (!reportHTML) return toast('先にプレビューを作成してください', true);
    let href = 'print-' + $('#papersize').value.replace(' ', '-').toLowerCase() + '.css',
      style = $('#printpage');
    if (style && style.getAttribute('href') === href) {
      window.print();
      return;
    }
    style = style || document.createElement('link');
    style.id = 'printpage';
    style.rel = 'stylesheet';
    style.onload = () => window.print();
    style.onerror = () => toast('印刷用紙設定を読み込めませんでした', true);
    style.href = href;
    document.head.append(style);
  };
  $('#csvreport').onclick = () => {
    if (!csvRows.length) return toast('先に集計してください', true);
    download('attendance-report.csv', csv(csvRows), 'text/csv;charset=utf-8');
  };
}
function admin() {
  const pending = [];
  for (const l of D.lessons)
    for (const [sid, a] of Object.entries(D.attendance[l.id]?.records || {}))
      if (a.status === 'pending')
        pending.push({ l, s: D.students.find((s) => s.id === sid), a });
  $('#main').innerHTML =
    head('承認・月次管理', '公休の承認、月次確定・解除とバックアップを管理します。') +
    `<div class="card"><h2>公休の承認待ち</h2>${table(
      ['授業', '学生', '申請理由', '判断理由', '操作'],
      pending.map((p, i) => [
        E(p.l.date + ' ' + p.l.period + ' ' + p.l.subjectName),
        E(p.s?.number + ' ' + p.s?.name),
        E(p.a.reason),
        `<input id="approvalreason${i}" placeholder="承認・却下理由">`,
        `<button data-approve="${i}" data-decision="yes">承認</button> <button data-approve="${i}" data-decision="no" class="danger">却下</button>`,
      ]),
    )}</div><div class="card"><h2>月次確定・解除</h2><div class="actions"><input id="closemonth" type="month" value="${month}"><input id="closereason" placeholder="解除理由（解除時必須）"><button id="close" class="primary">月次確定</button><button id="unlock" class="danger">理由を付けて解除</button></div><p class="sub">翌月5日以降に実行します。未入力・公休承認待ちがある月は確定できません。解除前の帳票データも保持します。</p>${table(
      ['対象月', '状態', '版', '確定者', '確定日時', '解除理由', '保存版'],
      D.closures
        .slice()
        .reverse()
        .map((c, i) => [
          E(c.month),
          c.active ? '確定' : '解除済み',
          c.version,
          E(c.user),
          E(new Date(c.time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })),
          E(c.unlockReason || ''),
          `<button data-snapshot="${c.id}">確定当時を表示</button>`,
        ]),
    )}</div>${D.me.role === 'admin' ? `<div class="card"><h2>バックアップ・復元</h2><p>ブラウザ内保存とJSON保存に対応しています。授業の終了時にJSONファイルを保存してください。</p><p class="sub">自動時刻バックアップ・別媒体への自動保存は、この確認版では行いません。</p>${D.backupError ? `<div class="notice error">保存失敗：${E(D.backupError)}</div>` : ''}<div class="actions"><button id="backupdownload">全データをJSON保存</button></div><label>復元するバックアップJSON<input id="restorefile" type="file" accept=".json"></label><div id="restorepreview"></div></div>` : ''}<div class="card"><h2>直近の操作履歴</h2>${table(
      ['日時', '操作者', '操作', '理由'],
      D.audit
        .slice(-40)
        .reverse()
        .map((a) => [
          E(new Date(a.time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })),
          E(a.user),
          E(a.type),
          E(a.reason),
        ]),
    )}</div>`;
  $$('[data-approve]').forEach(
    (b) =>
      (b.onclick = async () => {
        let i = +b.dataset.approve,
          p = pending[i];
        await run('approve', {
          lessonId: p.l.id,
          studentId: p.s.id,
          approved: b.dataset.decision === 'yes',
          reason: $('#approvalreason' + i).value,
          revision: D.revision,
        });
      }),
  );
  $('#close').onclick = async () => {
    if (confirm('選択月を確定して入力をロックしますか？'))
      await run('close', {
        month: $('#closemonth').value,
        reason: $('#closereason').value,
        revision: D.revision,
      });
  };
  $('#unlock').onclick = () =>
    run('close', {
      month: $('#closemonth').value,
      unlock: true,
      reason: $('#closereason').value,
      revision: D.revision,
    });
  $$('[data-snapshot]').forEach(
    (b) =>
      (b.onclick = () => {
        const c = D.closures.find((c) => c.id === b.dataset.snapshot);
        frozenReport = true;
        const r = c.snapshot.summary,
          h = [
            '学籍番号',
            '氏名',
            '科目',
            '出席',
            '欠席',
            '遅刻',
            '公休',
            '承認待ち',
            '未入力',
            'D',
            '出席率',
          ];
        const savedSchool = D.school;
        D.school = c.snapshot.school;
        reportHTML = printReport(
          '確定当時の月次集計',
          h,
          r.map((x) => [
            E(x.number),
            E(x.name),
            E(x.subject),
            x.present,
            x.absent,
            x.late,
            x.excused,
            x.pending,
            x.unset,
            x.denominator,
            rateCell(x),
          ]),
          `${c.month} ｜ 版${c.version}${c.version > 1 ? ' 再発行' : ''} ｜ 確定 ${new Date(c.time).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} ｜ 規則 ${c.snapshot.rules.map((r) => r.id).join('/')}`,
        );
        D.school = savedSchool;
        $('#main').innerHTML =
          head(
            '確定当時の帳票',
            '保存した時点の学生・科目名・集計結果を表示します。',
            '<button id="backadmin">戻る</button>',
          ) +
          '<div class="actions noprint"><button id="printsnapshot">印刷・PDF保存</button></div><section class="report card">' +
          reportHTML +
          '</section>';
        $('#backadmin').onclick = admin;
        $('#printsnapshot').onclick = () => window.print();
      }),
  );
  if (D.me.role === 'admin') {
    $('#backupdownload').onclick = async () => {
      try {
        download(
          'attendance-local-' + today() + '.json',
          JSON.stringify(await api('backup'), null, 2),
        );
        toast('JSONファイルを保存しました');
      } catch (e) {
        toast(e.message, true);
      }
    };
    $('#restorefile').onchange = async (e) => {
      try {
        let f = e.target.files[0];
        if (f.size > 16e6) throw Error('上限16MBです');
        restoreData = JSON.parse(await f.text());
        let check = await api('restore-check', { data: restoreData });
        $('#restorepreview').innerHTML =
          `<div class="notice error">学生${check.students}名／授業${check.lessons}件／出欠${check.attendance}授業／履歴${check.audit}件／確定${check.closures}版。現在のデータ全体を置き換えます。必要なら先にJSON保存してください。</div><label>確認文字「復元する」を入力<input id="restoreconfirm"></label><button id="restorerun" class="danger">バックアップで復元</button>`;
        $('#restorerun').onclick = async () => {
          try {
            await api('restore', {
              data: restoreData,
              confirm: $('#restoreconfirm').value,
              revision: check.revision,
            });
            toast('JSONから読み込みました');
            page = 'home';
            await load();
          } catch (e) {
            toast(e.message, true);
          }
        };
      } catch (e) {
        toast(e.message, true);
      }
    };
  }
}
window.addEventListener('beforeunload', (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});
load().catch((e) => {
  $('#app').innerHTML =
    '<div class="card"><h1>データを開けませんでした</h1><p>' +
    E(e.message) +
    '</p></div>';
});
