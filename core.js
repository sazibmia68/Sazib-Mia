const C = (() => {
  'use strict';
  const id = () =>
    globalThis.crypto?.randomUUID?.() ||
    'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  function date(v) {
    return (
      typeof v === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v
    );
  }
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function eligible(s, l) {
    return (
      s.periods.some(
        (p) =>
          p.classId === l.classId && p.start <= l.date && (!p.end || p.end >= l.date),
      ) &&
      s.enrollments.some(
        (p) =>
          p.subjectId === l.subjectId && p.start <= l.date && (!p.end || p.end >= l.date),
      )
    );
  }
  function normalize(r) {
    check(
      ['unset', 'present', 'absent', 'late', 'pending', 'excused'].includes(r.status),
      '出欠区分が不正です',
    );
    let minutes = r.minutes === '' || r.minutes == null ? null : Number(r.minutes);
    check(
      minutes === null || (Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440),
      '分数は0～1440の整数です',
    );
    if (r.status === 'present') {
      check(minutes === null || minutes === 0, '出席は0分です');
      minutes = 0;
    }
    if (r.status === 'late') {
      check(minutes !== null && minutes >= 1, '遅刻分数を入力してください');
      if (minutes >= 16) r = { ...r, status: 'absent' };
    } else if (r.status === 'absent')
      check(
        minutes === null || minutes >= 16,
        '欠席の遅延分数は16分以上、通常欠席は空欄です',
      );
    else if (r.status !== 'present')
      check(minutes === null, 'この区分の分数は空欄にしてください');
    check(
      !['pending', 'excused'].includes(r.status) || String(r.reason || '').trim(),
      '公休の理由が必要です',
    );
    return { status: r.status, minutes, reason: String(r.reason || '').slice(0, 2000) };
  }
  function ruleAt(db, day) {
    return (
      [...db.rules]
        .filter((r) => r.start <= day)
        .sort((a, b) => b.start.localeCompare(a.start))[0] || db.rules[0]
    );
  }
  function summarize(db, filter = {}) {
    const lessons = db.lessons.filter(
      (l) =>
        l.state !== 'cancelled' &&
        (!filter.from || l.date >= filter.from) &&
        (!filter.to || l.date <= filter.to) &&
        (!filter.classId || l.classId === filter.classId) &&
        (!filter.subjectId || l.subjectId === filter.subjectId),
    );
    const rows = [];
    for (const s of db.students.filter(
      (s) => !filter.studentId || s.id === filter.studentId,
    )) {
      for (const sub of db.subjects.filter(
        (x) => !filter.subjectId || x.id === filter.subjectId,
      )) {
        const ls = lessons.filter((l) => l.subjectId === sub.id && eligible(s, l));
        if (!ls.length) continue;
        let counts = { present: 0, absent: 0, late: 0, excused: 0, pending: 0, unset: 0 };
        let groups = {};
        for (const l of ls) {
          const a = db.attendance[l.id]?.records[s.id] || { status: 'unset' };
          counts[a.status]++;
          const rule = ruleAt(db, l.date);
          const g = (groups[rule.id] ??= {
            rule,
            present: 0,
            late: 0,
            excused: 0,
            total: 0,
          });
          g.total++;
          if (a.status in g && a.status !== 'total') g[a.status]++;
        }
        let denominator = 0,
          equivalent = 0;
        for (const g of Object.values(groups)) {
          denominator += g.total - g.excused;
          equivalent += g.present + g.late - Math.floor(g.late / g.rule.lateEvery);
        }
        const raw = denominator ? (equivalent / denominator) * 100 : null;
        const provisional = !!(counts.unset + counts.pending);
        rows.push({
          studentId: s.id,
          number: s.number,
          name: s.name,
          subjectId: sub.id,
          subject: sub.name,
          total: ls.length,
          ...counts,
          denominator,
          equivalent,
          provisional,
          rate:
            provisional || raw === null
              ? null
              : Math.round((raw + Number.EPSILON) * 10) / 10,
          warning: !provisional && raw !== null && raw < 80,
          rules: Object.keys(groups).join(','),
        });
      }
    }
    return rows;
  }
  function csv(rows) {
    return (
      '\ufeff' +
      rows
        .map((row) =>
          row
            .map(
              (v) =>
                '"' +
                String(v ?? '')
                  .replace(/^[\s]*[=+\-@]/, "'$&")
                  .replaceAll('"', '""') +
                '"',
            )
            .join(','),
        )
        .join('\r\n')
    );
  }
  function parseCSV(text) {
    text = text.replace(/^\ufeff/, '');
    let rows = [],
      row = [],
      v = '',
      q = false;
    for (let i = 0; i < text.length; i++) {
      let c = text[i];
      if (c === '"') {
        if (q && text[i + 1] === '"') {
          v += '"';
          i++;
        } else q = !q;
      } else if (c === ',' && !q) {
        row.push(v);
        v = '';
      } else if ((c === '\r' || c === '\n') && !q) {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(v);
        if (row.some((x) => x !== '')) rows.push(row);
        row = [];
        v = '';
      } else v += c;
    }
    check(!q, 'CSVの引用符が閉じていません');
    row.push(v);
    if (row.some((x) => x !== '')) rows.push(row);
    return [{ name: 'CSV', rows }];
  }

  return { id, date, check, eligible, normalize, summarize, csv, parseCSV, ruleAt };
})();
