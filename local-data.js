'use strict';
// Browser-only application state. There are no network requests or server dependencies.
const LocalAPI = (() => {
  const KEY = 'nki_attendance_local_v2';
  let db,
    backupError = '',
    storageAvailable = true;
  const user = (id, name, role) => ({
    id,
    login: id,
    name,
    role,
    active: true,
    classes: [],
    mustChange: false,
  });
  function blank() {
    return {
      format: 1,
      revision: 0,
      school: '専門学校ニホン国際ITカレッジ',
      students: [],
      classes: [],
      subjects: [],
      lessons: [],
      attendance: {},
      holidays: [],
      users: [
        user('admin', '管理者（確認用）', 'admin'),
        user('office', '教務（確認用）', 'office'),
        user('teacher', '教員（確認用）', 'teacher'),
      ],
      audit: [],
      closures: [],
      rules: [{ id: 'v1', start: '2000-01-01', lateEvery: 3 }],
      periods: ['AM1', 'AM2', 'PM1', 'PM2'],
      teacherEditOthers: false,
      backupDir: 'JSONファイルとして保存',
      checklist: {},
    };
  }
  let actor = 'admin';
  function current() {
    return (
      db.users.find((u) => u.id === actor && u.active) ||
      db.users.find((u) => u.active && u.role === 'admin')
    );
  }
  function sync() {
    if (!storageAvailable) return;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        let next = JSON.parse(raw);
        if (next.revision !== db.revision) db = next;
      }
    } catch (e) {
      throw Error('保存データを読み込めません。JSONから復元してください。');
    }
  }
  function persist(next) {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      backupError = '';
    } catch (e) {
      storageAvailable = false;
      backupError =
        'ブラウザ保存を利用できません（制限・容量超過など）。この画面を閉じる前にJSON保存してください。';
    }
    db = next;
  }
  try {
    const raw = localStorage.getItem(KEY);
    db = raw ? JSON.parse(raw) : blank();
    if (!raw) persist(db);
  } catch (e) {
    db = blank();
    storageAvailable = false;
    backupError = 'ブラウザ保存が制限されています。終了前にJSON保存してください。';
  }
  function result(x) {
    return structuredClone(x);
  }
  function fail(code, msg) {
    const e = Error(msg);
    e.status = code;
    throw e;
  }
  function requireRole(u, ...roles) {
    if (!roles.includes(u.role)) fail(403, 'この操作を行う権限がありません');
  }
  function edit(u, l, d = db) {
    return (
      u.role !== 'teacher' ||
      l.teacherId === u.id ||
      (d.teacherEditOthers && u.classes.includes(l.classId))
    );
  }
  function view(u, l) {
    return u.role !== 'teacher' || l.teacherId === u.id || u.classes.includes(l.classId);
  }
  function locked(d, month) {
    return d.closures.some((x) => x.month === month && x.active);
  }
  function guardMonth(d, day) {
    if (locked(d, day.slice(0, 7)))
      fail(409, '月次確定済みです。教務による理由付き解除が必要です');
  }
  function audit(d, u, type, target, before, after, reason) {
    d.audit.push({
      id: C.id(),
      time: new Date().toISOString(),
      userId: u.id,
      user: u.name,
      type,
      target,
      before,
      after,
      reason: String(reason || ''),
    });
  }
  function mutate(u, b, fn) {
    if (b.revision !== undefined && b.revision !== db.revision)
      fail(409, '他の操作でデータが更新されました。再読込してください');
    const next = structuredClone(db);
    const result = fn(next);
    next.revision++;
    persist(next);
    return result;
  }
  function cleanUser(u) {
    const { password, ...v } = u;
    return v;
  }
  function publicState(u) {
    const d = structuredClone(db);
    d.users = d.users.map(cleanUser);
    if (u.role === 'teacher') {
      d.lessons = d.lessons.filter((l) => view(u, l));
      const ids = new Set(d.lessons.map((l) => l.id));
      d.attendance = Object.fromEntries(
        Object.entries(d.attendance).filter(([k]) => ids.has(k)),
      );
      d.students = d.students.filter(
        (s) =>
          s.periods.some((p) => u.classes.includes(p.classId)) ||
          d.lessons.some((l) => l.teacherId === u.id && C.eligible(s, l)),
      );
      d.audit = d.audit.filter((a) => ids.has(a.target));
      d.closures = d.closures.map(({ snapshot, ...x }) => x);
      d.backupDir = '';
    }
    return { ...d, me: cleanUser(u), backupError, storageAvailable };
  }
  function validDate(x) {
    C.check(C.date(x), '日付はYYYY-MM-DDで指定してください');
  }
  function validPeriod(start, end) {
    validDate(start);
    if (end) {
      validDate(end);
      C.check(end >= start, '終了日は開始日以降です');
    }
  }
  function importPreview(d, b) {
    C.check(Array.isArray(b.rows) && b.rows.length <= 10000, '名簿データが不正です');
    validDate(b.start);
    C.check(
      b.mapping &&
        ['number', 'name', 'classId'].every((k) => /^\d+$/.test(String(b.mapping[k]))) &&
        new Set(['number', 'name', 'classId'].map((k) => String(b.mapping[k]))).size ===
          3,
      '必須列の対応が不正です',
    );
    const seen = new Set(),
      errors = [],
      candidates = [];
    b.rows.forEach((r, i) => {
      let line = i + (Number(b.header) || 1) + 1;
      const get = (k) => String(r[Number(b.mapping[k])] ?? '').trim();
      const number = get('number'),
        name = get('name'),
        className = get('classId'),
        kana = b.mapping.kana !== '' ? get('kana') : '';
      if (!number && !name && !className) return;
      let msg = [];
      if (!number || !name || !className) msg.push('学籍番号・氏名・クラスは必須');
      if (seen.has(number)) msg.push('ファイル内で学籍番号が重複');
      seen.add(number);
      if (msg.length) errors.push({ line, message: msg.join('／') });
      let old = d.students.find((s) => s.number === number);
      candidates.push({
        line,
        number,
        name,
        className,
        kana,
        action: old ? 'update' : 'new',
        before: old
          ? {
              name: old.name,
              className: d.classes.find((c) => c.id === old.periods.at(-1)?.classId)
                ?.name,
            }
          : null,
      });
    });
    C.check(candidates.length, '取込対象がありません');
    return { errors, candidates };
  }
  function validateBackup(d) {
    C.check(
      d?.format === 1 && Number.isInteger(d.revision),
      'バックアップ形式が不正です',
    );
    for (const k of [
      'students',
      'classes',
      'subjects',
      'lessons',
      'users',
      'audit',
      'closures',
      'rules',
      'periods',
      'holidays',
    ])
      C.check(Array.isArray(d[k]), k + 'が不正です');
    C.check(d.attendance && typeof d.attendance === 'object', '出欠が不正です');
    for (const key of ['students', 'classes', 'subjects', 'lessons', 'users', 'rules'])
      C.check(new Set(d[key].map((x) => x.id)).size === d[key].length, key + 'のID重複');
    C.check(
      d.users.some((u) => u.active && u.role === 'admin'),
      '有効な管理者が必要です',
    );
    C.check(
      new Set(d.students.map((s) => s.number)).size === d.students.length,
      '学籍番号が重複',
    );
    const has = (k, id) => d[k].some((x) => x.id === id);
    for (const s of d.students) {
      C.check(
        typeof s.number === 'string' && s.number && typeof s.name === 'string' && s.name,
        '学生が不正です',
      );
      C.check(
        Array.isArray(s.periods) && Array.isArray(s.enrollments),
        '学生期間が不正です',
      );
      for (const p of s.periods) {
        C.check(has('classes', p.classId), '所属の参照が不正です');
        validPeriod(p.start, p.end);
      }
      for (const p of s.enrollments) {
        C.check(has('subjects', p.subjectId), '履修の参照が不正です');
        validPeriod(p.start, p.end);
      }
    }
    for (const l of d.lessons) {
      validDate(l.date);
      C.check(
        has('classes', l.classId) &&
          has('subjects', l.subjectId) &&
          has('users', l.teacherId),
        '授業参照が不正です',
      );
      C.check(
        ['held', 'makeup', 'cancelled'].includes(l.state) && d.periods.includes(l.period),
        '授業区分が不正です',
      );
    }
    for (const [lid, a] of Object.entries(d.attendance)) {
      C.check(
        has('lessons', lid) && Number.isInteger(a.version) && a.records,
        '出欠参照が不正です',
      );
      for (const [sid, r] of Object.entries(a.records)) {
        C.check(has('students', sid), '学生参照が不正です');
        C.normalize(r);
      }
    }
    for (const u of d.users)
      C.check(['admin', 'office', 'teacher'].includes(u.role), '利用者が不正です');
    for (const r of d.rules) {
      validDate(r.start);
      C.check(Number.isInteger(r.lateEvery) && r.lateEvery > 0, '規則が不正です');
    }
    return d;
  }

  async function request(input, b = {}) {
    sync();
    const url = new URL(input, 'https://local.invalid/api/'),
      route = url.pathname,
      u = current();
    if (route === '/api/state') return result(publicState(u));
    if (route === '/api/switch') {
      const target = db.users.find((x) => x.id === b.userId && x.active);
      C.check(target, '利用者を選択してください');
      actor = target.id;
      return { ok: true };
    }
    if (route === '/api/file') {
      requireRole(u, 'admin');
      return { sheets: await LocalFiles.read(b.name, b.base64) };
    }
    if (route === '/api/backup') {
      requireRole(u, 'admin');
      return result(db);
    }
    if (route === '/api/restore-check') {
      requireRole(u, 'admin');
      const next = validateBackup(structuredClone(b.data));
      return {
        students: next.students.length,
        lessons: next.lessons.length,
        attendance: Object.keys(next.attendance).length,
        audit: next.audit.length,
        closures: next.closures.length,
        revision: db.revision,
      };
    }
    if (route === '/api/restore') {
      requireRole(u, 'admin');
      C.check(b.confirm === '復元する', '確認文字が必要です');
      C.check(b.revision === db.revision, '更新されたため再確認してください');
      const next = validateBackup(structuredClone(b.data));
      next.revision = db.revision + 1;
      next.backupDir = 'JSONファイルとして保存';
      next.checklist = next.checklist || {};
      audit(
        next,
        u,
        'JSON読込',
        'all',
        null,
        { students: next.students.length, lessons: next.lessons.length },
        '確認して復元',
      );
      persist(next);
      actor = next.users.find((x) => x.active && x.role === 'admin').id;
      return { ok: true };
    }
    if (route === '/api/checklist') {
      mutate(u, b, (d) => {
        d.checklist = d.checklist || {};
        d.checklist[b.id] = {
          checked: !!b.checked,
          note: String(b.note || ''),
          updatedAt: new Date().toISOString(),
        };
      });
      return { ok: true };
    }
    if (route === '/api/demo') {
      requireRole(u, 'admin');
      mutate(u, b, (d) => {
        C.check(
          !d.students.length &&
            !d.lessons.length &&
            !d.subjects.length &&
            !d.classes.length,
          '練習データは空の環境だけに追加できます',
        );
        const c = { id: C.id(), name: '1A', year: '2026' },
          sub = {
            id: C.id(),
            code: 'MATH01',
            name: '基礎数学Ⅰ',
            start: '2026-04-01',
            end: '',
          };
        d.classes.push(c);
        d.subjects.push(sub);
        for (const user of d.users) if (user.role === 'teacher') user.classes = [c.id];
        for (let i = 1; i <= 30; i++)
          d.students.push({
            id: C.id(),
            number: String(i).padStart(5, '0'),
            name:
              i === 1 ? 'サンプル 太郎' : 'サンプル学生 ' + String(i).padStart(2, '0'),
            kana: '',
            status: '在籍',
            periods: [{ id: C.id(), classId: c.id, start: '2026-04-01', end: '' }],
            enrollments: [
              { id: C.id(), subjectId: sub.id, start: '2026-04-01', end: '' },
            ],
          });
        const ss = [
          'present',
          'present',
          'present',
          'present',
          'present',
          'absent',
          'late',
          'late',
          'late',
          'excused',
        ];
        for (let i = 0; i < 10; i++) {
          const l = {
            id: C.id(),
            date: '2026-09-' + String(i + 1).padStart(2, '0'),
            period: 'AM1',
            classId: c.id,
            subjectId: sub.id,
            teacherId: (d.users.find((x) => x.role === 'teacher') || u).id,
            state: 'held',
            className: c.name,
            subjectName: sub.name,
            teacherName: (d.users.find((x) => x.role === 'teacher') || u).name,
          };
          d.lessons.push(l);
          d.attendance[l.id] = {
            version: 1,
            records: Object.fromEntries(
              d.students.map((s, j) => {
                const status = j === 0 ? ss[i] : 'present';
                return [
                  s.id,
                  {
                    status,
                    minutes: status === 'present' ? 0 : status === 'late' ? 5 : null,
                    reason: status === 'excused' ? '練習用の承認済み公休' : '',
                  },
                ];
              }),
            ),
            updatedAt: new Date().toISOString(),
            updatedBy: u.id,
          };
        }
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
        d.lessons.push({
          id: C.id(),
          date: today,
          period: 'AM1',
          classId: c.id,
          subjectId: sub.id,
          teacherId: (d.users.find((x) => x.role === 'teacher') || u).id,
          state: 'held',
          className: c.name,
          subjectName: sub.name,
          teacherName: (d.users.find((x) => x.role === 'teacher') || u).name,
        });
        audit(
          d,
          u,
          '練習データ追加',
          'demo',
          null,
          { students: 30, lessons: 11 },
          '管理者の明示操作',
        );
      });
      return result({ ok: true });
    }
    if (route === '/api/master') {
      requireRole(u, 'admin');
      mutate(u, b, (d) => {
        const x = b.value || {},
          kind = b.kind;
        C.check(
          [
            'classes',
            'subjects',
            'students',
            'users',
            'holidays',
            'enrollment',
            'enrollmentEnd',
            'status',
            'settings',
            'rule',
          ].includes(kind),
          '操作が不正です',
        );
        if (kind === 'settings') {
          C.check(x.school?.trim(), '学校名を入力してください');
          C.check(
            Array.isArray(x.periods) &&
              x.periods.length &&
              new Set(x.periods).size === x.periods.length,
            '時限が不正です',
          );
          C.check(
            d.lessons.every((l) => x.periods.includes(l.period)),
            '使用中の時限は削除できません',
          );
          const before = {
            school: d.school,
            periods: d.periods,
            teacherEditOthers: d.teacherEditOthers,
            backupDir: d.backupDir,
          };
          d.school = String(x.school);
          d.periods = x.periods.map(String);
          d.teacherEditOthers = !!x.teacherEditOthers;
          d.backupDir = String(x.backupDir || d.backupDir);
          audit(d, u, '設定', 'settings', before, x, b.reason);
          return;
        }
        if (kind === 'rule') {
          validDate(x.start);
          C.check(
            Number.isInteger(+x.lateEvery) && +x.lateEvery >= 1 && +x.lateEvery <= 100,
            '遅刻換算回数が不正です',
          );
          C.check(
            !d.rules.some((r) => r.start === x.start),
            '同一適用日の規則があります',
          );
          C.check(
            !d.closures.some((c) => c.active && x.start <= c.month + '-31'),
            '確定済み期間に影響する規則を追加できません',
          );
          let r = {
            id: 'v' + (d.rules.length + 1),
            start: x.start,
            lateEvery: +x.lateEvery,
          };
          d.rules.push(r);
          audit(d, u, '規則追加', r.id, null, r, b.reason);
          return;
        }
        if (kind === 'enrollmentEnd') {
          const s = d.students.find((s) => s.id === x.studentId);
          C.check(s, '学生がありません');
          const e = s.enrollments.find((e) => e.id === x.enrollmentId);
          C.check(e, '履修がありません');
          validPeriod(e.start, x.end);
          C.check(b.reason?.trim(), '変更理由が必要です');
          C.check(
            !d.closures.some(
              (c) =>
                c.active &&
                c.month + '-31' >= e.start &&
                c.month + '-01' <= (e.end || '9999-12-31') &&
                c.month + '-31' > x.end,
            ),
            '確定済み期間に影響する変更です',
          );
          const before = structuredClone(e);
          e.end = x.end;
          audit(d, u, '履修終了', s.id, before, e, b.reason);
          return;
        }
        if (kind === 'enrollment') {
          const s = d.students.find((s) => s.id === x.studentId);
          C.check(s, '学生がありません');
          C.check(
            d.subjects.some((s) => s.id === x.subjectId),
            '科目がありません',
          );
          validPeriod(x.start, x.end);
          C.check(
            !s.enrollments.some(
              (p) =>
                p.subjectId === x.subjectId &&
                (!p.end || p.end >= x.start) &&
                (!x.end || x.end >= p.start),
            ),
            '履修期間が重複しています',
          );
          C.check(
            !d.closures.some(
              (c) =>
                c.active &&
                x.start <= c.month + '-31' &&
                (!x.end || x.end >= c.month + '-01'),
            ),
            '確定済み月に履修を追加できません',
          );
          const e = {
            id: C.id(),
            subjectId: x.subjectId,
            start: x.start,
            end: x.end || '',
          };
          s.enrollments.push(e);
          audit(d, u, '履修追加', s.id, null, e, b.reason);
          return;
        }
        if (kind === 'status') {
          const s = d.students.find((s) => s.id === x.id);
          C.check(s, '学生がありません');
          validDate(x.date);
          C.check(['在籍', '休学', '退学', '除籍'].includes(x.status), '状態が不正です');
          C.check(b.reason?.trim(), '変更理由が必要です');
          C.check(
            !d.closures.some((c) => c.active && x.date <= c.month + '-31'),
            '確定済み期間の在籍は変更できません',
          );
          let before = structuredClone(s);
          if (x.status === '在籍') {
            C.check(
              d.classes.some((c) => c.id === x.classId),
              'クラスを選択してください',
            );
            const current = s.periods.find(
              (p) => p.start < x.date && (!p.end || p.end >= x.date),
            );
            if (current) {
              C.check(current.classId !== x.classId, '既に同じクラスに在籍しています');
              let end = new Date(x.date + 'T00:00:00Z');
              end.setUTCDate(end.getUTCDate() - 1);
              current.end = end.toISOString().slice(0, 10);
            }
            C.check(
              !s.periods.some((p) => !p.end || p.end >= x.date),
              '既存の在籍期間と重複しています',
            );
            s.periods.push({ id: C.id(), classId: x.classId, start: x.date, end: '' });
          } else {
            let prev = new Date(x.date + 'T00:00:00Z');
            prev.setUTCDate(prev.getUTCDate() - 1);
            let end = prev.toISOString().slice(0, 10);
            C.check(
              !s.periods.some((p) => p.start >= x.date),
              '適用日以前に開始した在籍期間が必要です',
            );
            for (const p of s.periods) if (!p.end || p.end >= x.date) p.end = end;
          }
          s.status = x.status;
          s.statusDate = x.date;
          audit(d, u, '学生状態', s.id, before, s, b.reason);
          return;
        }
        let arr = d[kind],
          old = arr.find((a) => a.id === x.id),
          value;
        if (old) C.check(b.reason?.trim(), '変更理由が必要です');
        if (kind === 'classes') {
          C.check(x.name?.trim(), 'クラス名が必要です');
          C.check(!arr.some((a) => a.id !== x.id && a.name === x.name), 'クラス名が重複');
          value = { id: old?.id || C.id(), name: x.name, year: String(x.year || '2026') };
        }
        if (kind === 'subjects') {
          C.check(x.code?.trim() && x.name?.trim(), '科目コード・科目名が必要です');
          validPeriod(x.start, x.end);
          C.check(
            !arr.some((a) => a.id !== x.id && a.code === x.code),
            '科目コードが重複',
          );
          value = {
            id: old?.id || C.id(),
            code: x.code,
            name: x.name,
            start: x.start,
            end: x.end || '',
          };
        }
        if (kind === 'students') {
          C.check(!old, '学生の変更は状態変更または名簿取込を利用してください');
          C.check(x.number?.trim() && x.name?.trim(), '学籍番号・氏名が必要です');
          C.check(!arr.some((a) => a.number === x.number), '学籍番号が重複');
          validDate(x.start);
          C.check(
            d.classes.some((c) => c.id === x.classId),
            'クラスを選択してください',
          );
          value = {
            id: C.id(),
            number: String(x.number),
            name: x.name,
            kana: x.kana || '',
            status: '在籍',
            periods: [{ id: C.id(), classId: x.classId, start: x.start, end: '' }],
            enrollments: d.subjects.map((s) => ({
              id: C.id(),
              subjectId: s.id,
              start: x.start,
              end: '',
            })),
          };
        }
        if (kind === 'users') {
          C.check(
            x.login?.trim() &&
              x.name?.trim() &&
              ['admin', 'office', 'teacher'].includes(x.role),
            '利用者項目が不正です',
          );
          C.check(
            !arr.some((a) => a.id !== x.id && a.login === x.login),
            'ログイン名が重複',
          );
          value = {
            id: old?.id || C.id(),
            login: x.login,
            name: x.name,
            role: x.role,
            active: x.active !== false,
            classes: (x.classes || []).filter((id) => d.classes.some((c) => c.id === id)),
            mustChange: false,
          };
          C.check(
            value.id !== u.id || (value.active && value.role === 'admin'),
            '自分の管理者権限は変更できません',
          );
        }
        if (kind === 'holidays') {
          validDate(x.date);
          guardMonth(d, x.date);
          C.check(x.name?.trim(), '休日名が必要です');
          C.check(
            !x.classId || d.classes.some((c) => c.id === x.classId),
            'クラスが不正です',
          );
          C.check(
            !d.lessons.some(
              (l) =>
                l.date === x.date &&
                (!x.classId || l.classId === x.classId) &&
                l.state === 'held',
            ),
            '通常授業があります。先に休講にしてください',
          );
          value = {
            id: old?.id || C.id(),
            date: x.date,
            name: x.name,
            classId: x.classId || '',
          };
        }
        if (old) arr[arr.indexOf(old)] = value;
        else arr.push(value);
        audit(
          d,
          u,
          'マスタ ' + kind,
          value.id,
          old ? (kind === 'users' ? cleanUser(old) : old) : null,
          kind === 'users' ? cleanUser(value) : value,
          b.reason,
        );
      });
      return result({ ok: true });
    }
    if (route === '/api/lesson') {
      requireRole(u, 'admin', 'office', 'teacher');
      mutate(u, b, (d) => {
        let x = b.value,
          old = d.lessons.find((l) => l.id === x.id);
        if (old) {
          C.check(edit(u, old, d), '担当外の授業は変更できません');
          guardMonth(d, old.date);
          C.check(b.reason?.trim(), '変更理由が必要です');
          C.check(
            !d.attendance[old.id] ||
              ['date', 'period', 'classId', 'subjectId'].every((k) => old[k] === x[k]),
            '出欠入力済み授業の日付・時限・クラス・科目は変更できません',
          );
        }
        validDate(x.date);
        guardMonth(d, x.date);
        C.check(
          d.classes.some((c) => c.id === x.classId) &&
            d.subjects.some((s) => s.id === x.subjectId) &&
            d.users.some((a) => a.active && a.id === x.teacherId),
          'クラス・科目・担当者が不正です',
        );
        const sub = d.subjects.find((s) => s.id === x.subjectId);
        C.check(
          sub.start <= x.date && (!sub.end || sub.end >= x.date),
          '科目の開講期間外です',
        );
        C.check(
          d.periods.includes(x.period) &&
            ['held', 'cancelled', 'makeup'].includes(x.state),
          '時限・実施区分が不正です',
        );
        C.check(
          u.role !== 'teacher' || x.teacherId === u.id,
          '教員は自分の担当授業のみ登録できます',
        );
        C.check(
          !d.lessons.some(
            (l) =>
              l.id !== x.id &&
              l.classId === x.classId &&
              l.date === x.date &&
              l.period === x.period,
          ),
          '同じクラス・日時に授業があります',
        );
        C.check(
          x.state !== 'held' ||
            !d.holidays.some(
              (h) => h.date === x.date && (!h.classId || h.classId === x.classId),
            ),
          '休日は通常授業を登録できません。補講を選択してください',
        );
        const c = d.classes.find((c) => c.id === x.classId),
          s = d.subjects.find((s) => s.id === x.subjectId),
          t = d.users.find((t) => t.id === x.teacherId);
        let l = {
          id: old?.id || C.id(),
          date: x.date,
          period: x.period,
          classId: x.classId,
          subjectId: x.subjectId,
          teacherId: x.teacherId,
          state: x.state,
          className: old?.className || c.name,
          subjectName: old?.subjectName || s.name,
          teacherName: old?.teacherName || t.name,
        };
        if (old) d.lessons[d.lessons.indexOf(old)] = l;
        else d.lessons.push(l);
        audit(d, u, '授業', l.id, old || null, l, b.reason);
      });
      return result({ ok: true });
    }
    if (route === '/api/attendance') {
      const l = db.lessons.find((l) => l.id === b.lessonId);
      C.check(l, '授業がありません');
      if (!edit(u, l)) fail(403, '担当外の授業は更新できません');
      guardMonth(db, l.date);
      C.check(l.state !== 'cancelled', '休講の出欠は入力できません');
      const a = db.attendance[l.id];
      if ((a?.version || 0) !== b.version)
        fail(409, '競合：先に別の教員が保存しました。入力を控えて再読込してください');
      mutate(u, {}, (d) => {
        const old = d.attendance[l.id];
        if (old) C.check(b.reason?.trim(), '保存済み出欠の訂正理由が必要です');
        const records = structuredClone(old?.records || {}),
          students = d.students.filter((s) => C.eligible(s, l));
        C.check(
          Array.isArray(b.records) &&
            b.records.length === students.length &&
            new Set(b.records.map((r) => r.studentId)).size === students.length,
          '対象学生全員の出欠が必要です',
        );
        for (const r of b.records) {
          C.check(
            students.some((s) => s.id === r.studentId),
            '対象外の学生です',
          );
          let v = C.normalize(r),
            before = records[r.studentId] || {
              status: 'unset',
              minutes: null,
              reason: '',
            };
          if (v.status === 'excused' && JSON.stringify(v) !== JSON.stringify(before))
            C.check(u.role !== 'teacher', '公休は教務承認が必要です');
          if (v.status === 'pending')
            C.check(before.status === 'pending' || v.reason.trim(), '公休理由が必要です');
          if (JSON.stringify(v) !== JSON.stringify(before))
            audit(
              d,
              u,
              '出欠',
              l.id,
              { studentId: r.studentId, ...before },
              { studentId: r.studentId, ...v },
              b.reason || '初回入力',
            );
          records[r.studentId] = v;
        }
        d.attendance[l.id] = {
          version: (old?.version || 0) + 1,
          records,
          updatedAt: new Date().toISOString(),
          updatedBy: u.id,
        };
      });
      return result({ ok: true, version: db.attendance[l.id].version });
    }
    if (route === '/api/approve') {
      requireRole(u, 'office', 'admin');
      mutate(u, b, (d) => {
        let l = d.lessons.find((l) => l.id === b.lessonId);
        C.check(l, '授業がありません');
        guardMonth(d, l.date);
        let a = d.attendance[l.id],
          r = a?.records[b.studentId];
        C.check(r?.status === 'pending', '承認待ちではありません');
        C.check(b.reason?.trim(), '承認・却下理由が必要です');
        const before = structuredClone(r);
        r.status = b.approved ? 'excused' : 'absent';
        a.version++;
        audit(
          d,
          u,
          b.approved ? '公休承認' : '公休却下',
          l.id,
          { studentId: b.studentId, ...before },
          { studentId: b.studentId, ...r },
          b.reason,
        );
      });
      return result({ ok: true });
    }
    if (route === '/api/close') {
      requireRole(u, 'office', 'admin');
      C.check(/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month), '年月が不正です');
      mutate(u, b, (d) => {
        if (b.unlock) {
          let c = d.closures.find((c) => c.active && c.month === b.month);
          C.check(c, '確定済みではありません');
          C.check(b.reason?.trim(), '解除理由が必要です');
          c.active = false;
          c.unlockedAt = new Date().toISOString();
          c.unlockReason = b.reason;
          audit(d, u, '月次解除', c.id, null, { month: b.month }, b.reason);
        } else {
          C.check(!locked(d, b.month), '確定済みです');
          const today = new Date().toLocaleDateString('sv-SE', {
            timeZone: 'Asia/Tokyo',
          });
          let due = new Date(b.month + '-01T00:00:00Z');
          due.setUTCMonth(due.getUTCMonth() + 1);
          due.setUTCDate(5);
          C.check(
            today >= due.toISOString().slice(0, 10),
            '翌月5日以降に月次確定できます',
          );
          const lessons = d.lessons.filter(
            (l) => l.date.startsWith(b.month) && l.state !== 'cancelled',
          );
          C.check(lessons.length, '対象授業がありません');
          for (const l of lessons)
            for (const s of d.students.filter((s) => C.eligible(s, l))) {
              let status = d.attendance[l.id]?.records[s.id]?.status || 'unset';
              C.check(
                !['unset', 'pending'].includes(status),
                `${l.date} ${l.period} ${s.number}：未入力・公休承認待ちがあります`,
              );
            }
          let c = {
            id: C.id(),
            month: b.month,
            active: true,
            version: d.closures.filter((c) => c.month === b.month).length + 1,
            time: new Date().toISOString(),
            user: u.name,
            snapshot: {
              school: d.school,
              lessons,
              students: structuredClone(d.students),
              attendance: structuredClone(d.attendance),
              rules: structuredClone(d.rules),
              summary: C.summarize(d, { from: b.month + '-01', to: b.month + '-31' }),
            },
          };
          d.closures.push(c);
          audit(
            d,
            u,
            '月次確定',
            c.id,
            null,
            { month: b.month, version: c.version },
            b.reason,
          );
        }
      });
      return result({ ok: true });
    }
    if (route === '/api/import-preview') {
      requireRole(u, 'admin');
      return result(importPreview(db, b));
    }
    if (route === '/api/import') {
      requireRole(u, 'admin');
      mutate(u, b, (d) => {
        const p = importPreview(d, b);
        C.check(!p.errors.length, 'エラーがあるため全件中止しました');
        C.check(
          !d.closures.some((c) => c.active && b.start <= c.month + '-31'),
          '確定済み月に影響する名簿は取込できません。開始日を確定月より後にしてください',
        );
        for (const r of p.candidates) {
          if ((b.exclude || []).includes(r.number)) continue;
          let c = d.classes.find((c) => c.name === r.className);
          if (!c) {
            c = { id: C.id(), name: r.className, year: b.start.slice(0, 4) };
            d.classes.push(c);
          }
          let old = d.students.find((s) => s.number === r.number);
          if (old) {
            C.check(b.reason?.trim(), '既存学生の更新理由が必要です');
            const before = structuredClone(old);
            old.name = r.name;
            old.kana = r.kana;
            const current = old.periods.find(
              (p) => p.start <= b.start && (!p.end || p.end >= b.start),
            );
            if (current && current.classId !== c.id) {
              C.check(
                current.start < b.start,
                'クラス変更日は既存開始日より後にしてください',
              );
              let end = new Date(b.start + 'T00:00:00Z');
              end.setUTCDate(end.getUTCDate() - 1);
              current.end = end.toISOString().slice(0, 10);
              C.check(
                !old.periods.some((p) => p !== current && (!p.end || p.end >= b.start)),
                '所属履歴が重複します',
              );
              old.periods.push({ id: C.id(), classId: c.id, start: b.start, end: '' });
            } else if (!current) {
              C.check(
                !old.periods.some((p) => p.start >= b.start),
                '将来の所属履歴と重複します',
              );
              old.periods.push({ id: C.id(), classId: c.id, start: b.start, end: '' });
              old.status = '在籍';
            }
            audit(d, u, '名簿更新', old.id, before, old, b.reason);
          } else {
            const s = {
              id: C.id(),
              number: r.number,
              name: r.name,
              kana: r.kana,
              status: '在籍',
              periods: [{ id: C.id(), classId: c.id, start: b.start, end: '' }],
              enrollments: d.subjects.map((s) => ({
                id: C.id(),
                subjectId: s.id,
                start: b.start,
                end: '',
              })),
            };
            d.students.push(s);
            audit(d, u, '名簿新規', s.id, null, s, '名簿取込');
          }
        }
      });
      return result({ ok: true });
    }
    if (route === '/api/summary') {
      let filter = Object.fromEntries(url.searchParams);
      const source = u.role === 'teacher' ? publicState(u) : db;
      return result(C.summarize(source, filter));
    }

    throw Error('この機能はローカル確認版では利用できません');
  }
  return { request };
})();
