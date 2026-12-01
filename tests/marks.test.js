// Ujian backend: penulisan markah item (marks.set) dengan Google palsu (MOCK). Bukti ujian ini BUKAN bukti integrasi Google sebenar.
// Jalankan: node tests/marks.test.js   | Mutasi: ERPK_CODE_GS=/laluan/Code.mutan.gs node tests/marks.test.js
const { freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');

const SUB = { S: '100000000000000000001', T: '100000000000000000002', A: '100000000000000000003', X: '100000000000000000004' };
const A2 = 'CLS-000002', A3 = 'CLS-000003', A1 = 'CLS-000001';

const CLASSES = [['class_id', 'class_code', 'class_name', 'intake_code', 'academic_year', 'status'],
  [A1, 'A1', 'A1', 'OGOS_2024', '2024', 'ARCHIVED'], [A2, 'A2', 'A2', 'JULAI_2025', '2025', 'ACTIVE'], [A3, 'A3', 'A3', 'JULAI_2026', '2026', 'ACTIVE']];
const UNITS = [['academic_unit_id', 'academic_group', 'unit_code', 'unit_name', 'sequence', 'version', 'status'],
  ['AU-000014', 'MODUL_TERAS', 'C07', 'UNIT C07', 7, 1, 'ACTIVE'], ['AU-000008', 'MODUL_TERAS', 'C01', 'UNIT C01', 1, 1, 'ACTIVE'],
  ['AU-000099', 'MODUL_TERAS', 'C99', 'TIDAK AKTIF', 99, 1, 'INACTIVE']];
const DEFS = [['assessment_definition_id', 'academic_unit_id', 'assessment_type', 'item_no', 'display_label', 'value_type', 'max_score', 'required', 'sequence', 'rule_version', 'status'],
  ['ASD-000100', 'AU-000014', 'KT', 1, 'KT 1', 'NUMERIC', 100, 'TRUE', 1, 1, 'ACTIVE'],
  ['ASD-000101', 'AU-000014', 'KT', 2, 'KT 2', 'NUMERIC', 100, 'TRUE', 2, 1, 'ACTIVE'],
  ['ASD-000102', 'AU-000014', 'KK', 1, 'KK 1', 'STATUS', '', 'TRUE', 3, 1, 'ACTIVE'],
  ['ASD-000103', 'AU-000014', 'PR', 1, 'PR 1', 'NUMERIC', 100, 'TRUE', 4, 1, 'ACTIVE'],
  ['ASD-000104', 'AU-000014', 'KT', 3, 'KT 3', 'NUMERIC', 100, 'TRUE', 5, 1, 'INACTIVE'],
  ['ASD-000105', 'AU-000014', 'KT', 4, 'KT 4', 'NUMERIC', '', 'TRUE', 6, 1, 'ACTIVE'], // max tiada: data pelik
  ['ASD-000200', 'AU-000008', 'KT', 1, 'C01 KT 1', 'NUMERIC', 100, 'TRUE', 1, 1, 'ACTIVE'],
  ['ASD-000300', 'AU-000099', 'KT', 1, 'C99 KT 1', 'NUMERIC', 100, 'TRUE', 1, 1, 'ACTIVE']];
const ENROLS = [['enrolment_id', 'student_id', 'class_id', 'enrolment_status', 'display_order'],
  ['ENR-000001', 'STU-000001', A2, 'ACTIVE', 1],      // RPK FINAL (terkunci)
  ['ENR-000002', 'STU-000002', A2, 'WITHDRAWN', 2],
  ['ENR-000003', 'STU-000003', A3, 'ACTIVE', 1],      // RPK DRAFT
  ['ENR-000004', 'STU-000004', A1, 'ACTIVE', 1],      // kelas ARCHIVED
  ['ENR-000005', 'STU-000005', A3, 'ACTIVE', 2]];
const STUDENTS = [['student_id', 'matrix_number', 'official_name', 'ic_number', 'status'],
  ['STU-000001', 'M1', 'P SATU', 'IC1', 'ACTIVE'], ['STU-000002', 'M2', 'P DUA', 'IC2', 'ACTIVE'], ['STU-000003', 'M3', 'P TIGA', 'IC3', 'ACTIVE'],
  ['STU-000004', 'M4', 'P EMPAT', 'IC4', 'ACTIVE'], ['STU-000005', 'M5', 'P LIMA', 'IC5', 'ACTIVE']];
const MH = ['mark_attempt_id', 'enrolment_id', 'assessment_definition_id', 'attempt_no', 'numeric_score', 'status_value', 'active_for_calculation', 'entry_status', 'entered_by', 'entered_at', 'updated_by', 'updated_at', 'source', 'notes'];
const mrow = (id, e, d, n, s, k, act) => [id, e, d, n, s, k, act, 'SAVED', 'SYSTEM_BOOTSTRAP', '2026-08-11T21:18:00+08:00', 'SYSTEM_BOOTSTRAP', '2026-08-11T21:18:00+08:00', 'MIGRATION', 'Legacy'];
const MARKS = [MH,
  mrow('MAT-000001', 'ENR-000003', 'ASD-000100', 1, 40, '', 'FALSE'),   // attempt 1 tidak aktif
  mrow('MAT-000002', 'ENR-000003', 'ASD-000100', 2, 60, '', 'TRUE'),    // attempt 2 aktif
  mrow('MAT-000003', 'ENR-000003', 'ASD-000102', 1, '', 'BELUM_DINILAI', 'TRUE'),
  mrow('MAT-000004', 'ENR-000001', 'ASD-000100', 1, 70, '', 'TRUE'),    // terkunci
  mrow('MAT-000005', 'ENR-000005', 'ASD-000101', 1, 0, '', 'TRUE'),
  mrow('MAT-000006', 'ENR-000005', 'ASD-000103', 1, 50, '', 'FALSE')];  // ada baris tetapi tiada yang aktif
const RPK = [['rpk_record_id', 'enrolment_id', 'rpk_status', 'rpk_version', 'locked'],
  ['RPK-1', 'ENR-000001', 'FINAL', 1, 'TRUE'], ['RPK-2', 'ENR-000003', 'DRAFT', 1, 'FALSE']];

const clone = a => a.map(r => r.slice());
function world(opts = {}) {
  const sheets = { CLASSES: clone(CLASSES), ACADEMIC_UNITS: clone(UNITS), ASSESSMENT_DEFINITIONS: clone(DEFS), STUDENTS: clone(STUDENTS),
    ENROLMENTS: clone(ENROLS), MARK_ATTEMPTS: clone(MARKS), RPK_STATUS: clone(RPK) };
  if (opts.tweak) opts.tweak(sheets);
  const rows = [
    userRow({ user_id: 'USR-000001', google_subject_id: SUB.S, email: 's@gmail.com', display_name: 'Super', role_code: 'SUPERADMIN' }),
    userRow({ user_id: 'USR-000002', google_subject_id: SUB.T, email: 't@gmail.com', display_name: 'Cikgu', role_code: 'TEACHER' }),
    userRow({ user_id: 'USR-000003', google_subject_id: SUB.A, email: 'a@gmail.com', display_name: 'Admin', role_code: 'ADMIN' }),
    userRow({ user_id: 'USR-000004', google_subject_id: SUB.X, email: 'x@gmail.com', display_name: 'Tak aktif', role_code: 'TEACHER' })
  ];
  const claims = { [tok('S')]: claimsFor('s@gmail.com', SUB.S), [tok('T')]: claimsFor('t@gmail.com', SUB.T),
    [tok('A')]: claimsFor('a@gmail.com', SUB.A), [tok('X')]: claimsFor('x@gmail.com', SUB.X) };
  const props = Object.assign({ MARKS_WRITE_CLASSES: opts.gate === undefined ? A2 + ',' + A3 + ',' + A1 : opts.gate }, opts.props || {});
  const env = freshEnv(rows, claims, { extraSheets: sheets, props });
  const login = k => post(env.ctx, { action: 'login', idToken: tok(k) }).sessionToken;
  env.S = { S: login('S'), T: login('T'), A: login('A'), X: login('X') };
  env.call = (as, action, body = {}) => post(env.ctx, Object.assign({ action, sessionToken: env.S[as] || as }, body));
  env.grid = (as, classId, unitCode) => env.call(as, 'grid.get', { classId, unitCode });
  env.set = (as, classId, unitCode, changes) => env.call(as, 'marks.set', { classId, unitCode, changes });
  env.snap = () => JSON.stringify([env.sheets.USERS.data, env.sheets.AUDIT_LOG.data, ...Object.keys(sheets).map(n => env.sheets[n].data)]);
  env.marks = () => { const d = env.sheets.MARK_ATTEMPTS.data; return d.slice(1).map(r => Object.fromEntries(d[0].map((h, i) => [h, r[i]]))); };
  env.audit = () => { const d = env.sheets.AUDIT_LOG.data; return d.slice(1).map(r => Object.fromEntries(d[0].map((h, i) => [h, r[i]]))).filter(a => a.entity_type === 'MARK'); };
  return env;
}
const ch = (e, d, v, b) => ({ e, d, v, b: b || { s: null, k: '' } });
const base = (s, k) => ({ s: s === undefined ? null : s, k: k || '' });

/* ───────── Sesi, pintu dan peranan ───────── */
t('Tanpa token / token rawak / pengguna dinyahaktif → SESSION_INVALID dan sheet tidak berubah', () => {
  const e = world(); const before = e.snap(); const c = [ch('ENR-000003', 'ASD-000101', 55)];
  eq(post(e.ctx, { action: 'marks.set', classId: A3, unitCode: 'C07', changes: c }).code, 'SESSION_INVALID');
  eq(e.set('f'.repeat(64), A3, 'C07', c).code, 'SESSION_INVALID');
  e.sheets.USERS.data[4][5] = 'INACTIVE'; eq(e.set('X', A3, 'C07', c).code, 'SESSION_INVALID');
  eq(e.marks().length, MARKS.length - 1); eq(e.audit().length, 0); eq(before.length > 0, true);
});
t('Pintu tertutup secara lalai: MARKS_WRITE_CLASSES tiada/kosong/kelas lain → WRITE_DISABLED, tiada perubahan, tiada audit', () => {
  [undefined, '', '   ', A2, 'CLS-000009', 'TEST_ID'].forEach(g => {
    const e = world(g === undefined ? { props: { MARKS_WRITE_CLASSES: undefined }, gate: '' } : { gate: g });
    const b = e.snap(); const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 55)]);
    eq([r.ok, r.code], [false, 'WRITE_DISABLED'], String(g)); eq(e.snap() === b, true, String(g));
  });
});
t('Pintu: class_id tepat sahaja (CLS-000030 tidak membuka CLS-000003; pemisah koma/ruang/koma bertitik diterima)', () => {
  ['CLS-000030', 'CLS-0000031', 'XCLS-000003', 'cls-000003'].forEach(g => eq(world({ gate: g }).set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).code, 'WRITE_DISABLED', g));
  ['CLS-000003', 'CLS-000002, CLS-000003', 'CLS-000002 CLS-000003', 'CLS-000002;CLS-000003'].forEach(g =>
    eq(world({ gate: g }).set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).ok, true, g));
});
t('Kelas ARCHIVED ditolak (CLASS_CLOSED) walaupun pintu dibuka untuknya', () => {
  const e = world(); const b = e.snap();
  const r = e.set('T', A1, 'C07', [ch('ENR-000004', 'ASD-000101', 5)]); eq([r.ok, r.code], [false, 'CLASS_CLOSED']); eq(e.snap() === b, true);
});
t('TEACHER, ADMIN dan SUPERADMIN boleh menulis apabila pintu dibuka (sementara, DEC-038/037)', () => {
  ['T', 'A', 'S'].forEach((k, i) => {
    const e = world(); const r = e.set(k, A3, 'C07', [ch('ENR-000003', 'ASD-000101', 10 + i)]);
    eq(r.ok, true, k); eq(e.audit()[0].actor_user_id, { T: 'USR-000002', A: 'USR-000003', S: 'USR-000001' }[k]);
  });
});
t('Kelas atau unit tidak wujud / unit tidak aktif → NOT_FOUND dengan medan', () => {
  const e = world({ gate: 'CLS-000009,' + A3 });
  eq([e.set('T', 'CLS-000009', 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).code], ['NOT_FOUND']);
  const r = e.set('T', A3, 'C55', [ch('ENR-000003', 'ASD-000101', 5)]); eq([r.code, r.field], ['NOT_FOUND', 'unitCode']);
  const b = e.snap(); const r2 = e.set('T', A3, 'C99', [ch('ENR-000003', 'ASD-000300', 5)]); eq([r2.code, r2.field], ['NOT_FOUND', 'unitCode']); eq(e.snap() === b, true);
});

/* ───────── Bentuk permintaan ───────── */
t('Bentuk salah → BAD_REQUEST (classId, unitCode, changes) dan tiada perubahan', () => {
  const e = world(); const b = e.snap(); const ok = [ch('ENR-000003', 'ASD-000101', 5)];
  [undefined, null, 5, 'cls-000003', 'CLS-00003', 'CLS-000003 ', ['CLS-000003']].forEach(v => eq(e.set('T', v, 'C07', ok).field, 'classId', JSON.stringify(v)));
  [undefined, null, 7, 'c07', 'C07 ', "C07'", ''].forEach(v => eq(e.set('T', A3, v, ok).field, 'unitCode', JSON.stringify(v)));
  const bad = [undefined, null, 'x', {}, [], new Array(41).fill(0).map((_, i) => ch('ENR-' + String(i + 1).padStart(6, '0'), 'ASD-000101', 1)),
    [null], ['x'], [ch('enr-000003', 'ASD-000101', 5)], [ch('ENR-000003', 'asd-000101', 5)], [ch('ENR-00003', 'ASD-000101', 5)], [ch('ENR-000003', 'ASD-000101;', 5)], [ch('ENR-000003;x', 'ASD-000101', 5)], [ch('ENR-0000033', 'ASD-000101', 5)], [ch('XENR-000003', 'ASD-000101', 5)], [ch('ENR-000003', 'XASD-000101', 5)], [ch('ENR-000003', 'ASD-0001011', 5)], [ch('ENR-000003\n', 'ASD-000101', 5)],
    [ch('ENR-000003', 'ASD-000101', [5])], [ch('ENR-000003', 'ASD-000101', { a: 1 })], [ch('ENR-000003', 'ASD-000101', true)], [ch('ENR-000003', 'ASD-000101', 'x'.repeat(41))],
    [{ e: 'ENR-000003', d: 'ASD-000101', v: 5 }], [{ e: 'ENR-000003', d: 'ASD-000101', v: 5, b: null }], [{ e: 'ENR-000003', d: 'ASD-000101', v: 5, b: { s: '5', k: '' } }],
    [{ e: 'ENR-000003', d: 'ASD-000101', v: 5, b: { s: null, k: 5 } }], [{ e: 'ENR-000003', d: 'ASD-000101', v: 5, b: { s: null } }],
    [ch('ENR-000003', 'ASD-000101', 5), ch('ENR-000003', 'ASD-000101', 6)]]; // pendua dalam satu permintaan
  bad.forEach((c, i) => { const r = e.set('T', A3, 'C07', c); eq([r.ok, r.code, r.field], [false, 'BAD_REQUEST', 'changes'], 'kes ' + i); });
  eq(e.snap() === b, true);
});
t('Had 40 perubahan diterima; 41 ditolak', () => {
  const e = world({ tweak: s => { for (let i = 6; i <= 45; i++) s.ENROLMENTS.push(['ENR-' + String(i).padStart(6, '0'), 'STU-000003', A3, 'ACTIVE', i]); } });
  const mk = n => Array.from({ length: n }, (_, i) => ch('ENR-' + String(i + 6).padStart(6, '0'), 'ASD-000101', 1));
  eq(e.set('T', A3, 'C07', mk(40)).ok, true); eq(e.set('T', A3, 'C07', mk(41)).code, 'BAD_REQUEST');
});

/* ───────── Penulisan: cipta, kemas kini, kosongkan, tiada perubahan ───────── */
t('CIPTA sel baharu: baris ditambah (attempt 1, aktif, SAVED, WEB), ID MAT berikutnya, audit MARK_CREATED', () => {
  const e = world(); const n0 = e.marks().length;
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 85.5)]);
  eq(r.ok, true); eq(r.results, [{ i: 0, r: 'OK', cell: { s: 85.5, k: '', n: 1, t: 1 } }]);
  const m = e.marks(); eq(m.length, n0 + 1);
  const row = m[m.length - 1];
  eq([row.mark_attempt_id, row.enrolment_id, row.assessment_definition_id, row.attempt_no, row.numeric_score, row.status_value, row.active_for_calculation],
    ['MAT-000007', 'ENR-000003', 'ASD-000101', 1, 85.5, '', true]);
  eq([row.entry_status, row.entered_by, row.updated_by, row.source, row.notes], ['SAVED', 'USR-000002', 'USR-000002', 'WEB', '']);
  eq(/^\d{4}-\d{2}-\d{2}T/.test(row.entered_at) && row.entered_at === row.updated_at, true);
  const a = e.audit(); eq(a.length, 1);
  eq([a[0].action, a[0].entity_type, a[0].entity_id, a[0].old_value, a[0].new_value, a[0].reason], ['MARK_CREATED', 'MARK', 'MAT-000007', '', '85.5', 'ENR-000003 ASD-000101 CLS-000003 C07']);
});
t('Beberapa CIPTA dalam satu permintaan mendapat ID berturutan; sel 0 dikekalkan sebagai 0 (bukan kosong)', () => {
  const e = world(); const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 0), ch('ENR-000003', 'ASD-000103', 100), ch('ENR-000005', 'ASD-000100', 7.25)]);
  eq(r.results.map(x => x.r), ['OK', 'OK', 'OK']);
  const m = e.marks().slice(-3); eq(m.map(x => x.mark_attempt_id), ['MAT-000007', 'MAT-000008', 'MAT-000009']); eq(m[0].numeric_score, 0);
  eq(e.audit().map(a => a.action), ['MARK_CREATED', 'MARK_CREATED', 'MARK_CREATED']);
});
t('KEMAS KINI: attempt AKTIF (bukan attempt 1) diubah di tempat; jumlah baris tidak bertambah; attempt 1 utuh; audit lama→baharu', () => {
  const e = world(); const n0 = e.marks().length;
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 72, base(60))]);
  eq(r.results[0].cell, { s: 72, k: '', n: 2, t: 2 }); eq(e.marks().length, n0);
  const m = e.marks(); eq([m[0].numeric_score, m[0].updated_by], [40, 'SYSTEM_BOOTSTRAP']); eq([m[1].numeric_score, m[1].updated_by, m[1].attempt_no], [72, 'USR-000002', 2]);
  eq([m[1].entered_by, m[1].source], ['SYSTEM_BOOTSTRAP', 'MIGRATION']); // asal-usul entri tidak ditimpa
  const a = e.audit()[0]; eq([a.action, a.entity_id, a.old_value, a.new_value], ['MARK_UPDATED', 'MAT-000002', '60', '72']);
});
t('Dua attempt aktif (data tidak konsisten): attempt_no tertinggi yang dikemas kini, selari dengan grid.get', () => {
  const e = world({ tweak: s => s.MARK_ATTEMPTS.push(mrow('MAT-000010', 'ENR-000005', 'ASD-000100', 1, 11, '', 'TRUE'), mrow('MAT-000011', 'ENR-000005', 'ASD-000100', 3, 33, '', 'TRUE'), mrow('MAT-000012', 'ENR-000005', 'ASD-000100', 2, 22, '', 'TRUE')) });
  eq(e.grid('T', A3, 'C07').marks['ENR-000005']['ASD-000100'].s, 33);
  const r = e.set('T', A3, 'C07', [ch('ENR-000005', 'ASD-000100', 44, base(33))]);
  eq(r.results[0].cell, { s: 44, k: '', n: 3, t: 3 }); eq(e.marks().filter(m => m.enrolment_id === 'ENR-000005' && m.assessment_definition_id === 'ASD-000100').map(m => m.numeric_score), [11, 44, 22]);
});
t('KOSONGKAN: v=null mengosongkan skor, baris dikekalkan (aktif), audit MARK_CLEARED', () => {
  const e = world(); const n0 = e.marks().length;
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', null, base(60))]);
  eq(r.results[0].cell, { s: null, k: '', n: 2, t: 2 }); eq(e.marks().length, n0); eq(e.marks()[1].numeric_score, '');
  eq(e.marks()[1].active_for_calculation, 'TRUE'); // tidak disentuh
  const a = e.audit()[0]; eq([a.action, a.old_value, a.new_value], ['MARK_CLEARED', '60', '']);
});
t('Tiada perubahan (nilai sama) → NOOP, tiada tulis, tiada audit; kosongkan sel yang tiada → NOOP', () => {
  const e = world(); const b = e.snap();
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 60, base(60)), ch('ENR-000003', 'ASD-000101', null)]);
  eq(r.results.map(x => x.r), ['NOOP', 'NOOP']); eq(e.snap() === b, true);
});
t('STATUS (KK): BELUM_DINILAI → TELAH_DINILAI, cipta dan kosongkan; skor kekal kosong', () => {
  const e = world();
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000102', 'TELAH_DINILAI', base(null, 'BELUM_DINILAI'))]).results[0].cell, { s: null, k: 'TELAH_DINILAI', n: 1, t: 1 });
  eq(e.marks()[2].status_value, 'TELAH_DINILAI'); eq(e.marks()[2].numeric_score, '');
  eq(e.set('T', A3, 'C07', [ch('ENR-000005', 'ASD-000102', 'BELUM_DINILAI')]).results[0].r, 'OK');
  eq(e.marks().slice(-1)[0].status_value, 'BELUM_DINILAI');
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000102', null, base(null, 'TELAH_DINILAI'))]).results[0].r, 'OK');
  eq(e.marks()[2].status_value, '');
});
t('Pusingan balik: grid.get selepas marks.set memulangkan nilai baharu dengan n dan t yang sama', () => {
  const e = world(); e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 72, base(60)), ch('ENR-000005', 'ASD-000100', 33.33)]);
  const g = e.grid('T', A3, 'C07').marks;
  eq(g['ENR-000003']['ASD-000100'], { s: 72, k: '', n: 2, t: 2 }); eq(g['ENR-000005']['ASD-000100'], { s: 33.33, k: '', n: 1, t: 1 });
});

/* ───────── Pengesahan nilai ───────── */
t('Nilai numerik: 0, 100, 0.07, 85.5, 33.33 diterima; -1, 100.01, 101, 85.555, 1e-9, "50", "=1+1" ditolak (BAD_VALUE) tanpa tulis', () => {
  [0, 100, 0.07, 85.5, 33.33, 99.99].forEach(v => { const e = world(); eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', v)]).results[0].r, 'OK', String(v)); eq(e.marks().slice(-1)[0].numeric_score, v); });
  [-1, -0.01, 100.01, 101, 1e9, 85.555, 1e-9, '50', '=1+1', '+5', '@x', 'TELAH_DINILAI'].forEach(v => {
    const e = world(); const b = e.snap(); const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', v)]);
    eq([r.ok, r.results[0].r, r.results[0].code], [true, 'REJECTED', 'BAD_VALUE'], String(v)); eq(e.snap() === b, true, String(v));
  });
});
t('Nilai status: hanya BELUM_DINILAI / TELAH_DINILAI; nombor, "LULUS", huruf kecil, "=x" ditolak pada item KK', () => {
  [5, 0, 'LULUS', 'telah_dinilai', 'TELAH_DINILAI ', '=1+1', ''].forEach(v => {
    const e = world(); const b = e.snap(); const r = e.set('T', A3, 'C07', [ch('ENR-000005', 'ASD-000102', v)]);
    eq(r.results[0].code, 'BAD_VALUE', JSON.stringify(v)); eq(e.snap() === b, true);
  });
});
t('Item NUMERIC tanpa max_score (data pelik) ditolak; tiada tebakan had', () => {
  const e = world(); eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000105', 50)]).results[0].code, 'BAD_VALUE');
});

/* ───────── Penolakan per baris (baris lain tetap diproses) ───────── */
t('Penolakan: RPK FINAL → LOCKED; WITHDRAWN → ENROLMENT_INACTIVE; enrolment kelas lain → NOT_IN_CLASS; item unit lain/tidak aktif/tidak wujud → BAD_ITEM', () => {
  const e = world({ gate: A2 + ',' + A3 }); const b = e.snap();
  const r = e.set('T', A2, 'C07', [ch('ENR-000001', 'ASD-000101', 5), ch('ENR-000002', 'ASD-000101', 5), ch('ENR-000003', 'ASD-000101', 5),
    ch('ENR-000001', 'ASD-000200', 5), ch('ENR-000001', 'ASD-000104', 5), ch('ENR-000001', 'ASD-000999', 5), ch('ENR-000099', 'ASD-000101', 5)]);
  eq(r.results.map(x => x.code), ['LOCKED', 'ENROLMENT_INACTIVE', 'NOT_IN_CLASS', 'LOCKED', 'LOCKED', 'LOCKED', 'NOT_IN_CLASS']);
  eq(e.snap() === b, true);
  const r2 = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000200', 5), ch('ENR-000003', 'ASD-000104', 5), ch('ENR-000003', 'ASD-000999', 5)]);
  eq(r2.results.map(x => x.code), ['BAD_ITEM', 'BAD_ITEM', 'BAD_ITEM']);
});
t('RPK dikunci oleh locked=TRUE sahaja atau status FINAL sahaja (kedua-duanya mengunci)', () => {
  [['TRUE', 'DRAFT'], ['FALSE', 'FINAL'], [true, 'READY_FOR_REVIEW']].forEach(([lk, st]) => {
    const e = world({ tweak: s => { s.RPK_STATUS[2][2] = st; s.RPK_STATUS[2][4] = lk; } });
    eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).results[0].code, 'LOCKED', lk + '/' + st);
  });
});
t('Baris tanpa attempt aktif (data pelik) → NO_ACTIVE_ATTEMPT; tidak mencipta attempt baharu', () => {
  const e = world(); const b = e.snap(); const r = e.set('T', A3, 'C07', [ch('ENR-000005', 'ASD-000103', 60)]);
  eq(r.results[0].code, 'NO_ACTIVE_ATTEMPT'); eq(e.snap() === b, true);
});
t('KONFLIK: nilai asas klien tidak sepadan → CONFLICT dengan nilai semasa; sel TIDAK ditimpa; baris lain tetap ditulis', () => {
  const e = world();
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 99, base(55)), ch('ENR-000003', 'ASD-000101', 12), ch('ENR-000005', 'ASD-000101', 9, base(null))]);
  eq(r.results.map(x => x.r), ['CONFLICT', 'OK', 'CONFLICT']);
  eq(r.results[0].cell, { s: 60, k: '', n: 2, t: 2 }); eq(r.results[2].cell, { s: 0, k: '', n: 1, t: 1 });
  eq(e.marks()[1].numeric_score, 60); eq(e.marks().slice(-1)[0].numeric_score, 12); eq(e.audit().length, 1);
});
t('Konflik cipta: cikgu lain sudah isi sel yang klien lihat kosong → CONFLICT, bukan attempt berganda', () => {
  const e = world(); e.set('A', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 50)]);
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 60)]); eq(r.results[0].r, 'CONFLICT'); eq(r.results[0].cell.s, 50);
  eq(e.marks().filter(m => m.enrolment_id === 'ENR-000003' && m.assessment_definition_id === 'ASD-000101').length, 1);
});
t('Hantar sama dua kali (klik ganda / cuba semula selepas rangkaian putus) → kali kedua NOOP, tidak menggandakan baris atau audit', () => {
  const e = world(); const c = [ch('ENR-000003', 'ASD-000101', 50)];
  eq(e.set('T', A3, 'C07', c).results[0].r, 'OK'); eq(e.set('T', A3, 'C07', c).results[0].r, 'NOOP'); eq(e.audit().length, 1);
  eq(e.marks().filter(m => m.enrolment_id === 'ENR-000003' && m.assessment_definition_id === 'ASD-000101').length, 1);
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 50, base(50))]).results[0].r, 'NOOP'); eq(e.audit().length, 1);
});

/* ───────── Kebolehpercayaan: kunci, audit, gulung balik ───────── */
t('Kunci skrip dipegang dan dilepaskan pada jalan berjaya, ditolak dan gagal', () => {
  const e = world(); const l = e.locks;
  e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]); e.set('T', A3, 'C07', [ch('ENR-000099', 'ASD-000101', 5)]); e.set('T', A1, 'C07', [ch('ENR-000004', 'ASD-000101', 5)]);
  eq(l.wait, l.release);
  const e2 = world(); e2.sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  const w0 = e2.locks.wait; e2.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]);
  eq(e2.locks.wait - w0, 1); eq(e2.locks.wait, e2.locks.release);
});
t('Audit gagal separuh jalan → SERVER_ERROR, SEMUA perubahan markah digulung balik, dan log ditanda MARK_ROLLBACK untuk baris yang sudah diaudit', () => {
  const e = world(); const before = JSON.stringify(e.sheets.MARK_ATTEMPTS.data);
  let n = 0; const orig = e.sheets.AUDIT_LOG.appendRow.bind(e.sheets.AUDIT_LOG);
  e.sheets.AUDIT_LOG.appendRow = r => { if (++n === 3) throw new Error('AUDIT_FAIL'); orig(r); };
  const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 80, base(60)), ch('ENR-000003', 'ASD-000101', 5), ch('ENR-000005', 'ASD-000100', 9)]);
  eq([r.ok, r.code], [false, 'SERVER_ERROR']); eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), before);
  eq(e.audit().map(a => a.action), ['MARK_UPDATED', 'MARK_CREATED', 'MARK_ROLLBACK']);
  eq(e.audit()[2].entity_id, 'MAT-000002 MAT-000007');
});
t('Audit gagal pada perubahan pertama → tiada perubahan markah, tiada audit MARK', () => {
  const e = world({}); e.sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  const b = JSON.stringify(e.sheets.MARK_ATTEMPTS.data);
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).code, 'SERVER_ERROR'); eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), b); eq(e.audit().length, 0);
});
t('Tambah baris gagal → SERVER_ERROR, kemas kini terdahulu dalam permintaan dipulihkan, log ditanda MARK_ROLLBACK', () => {
  const e = world(); const b = JSON.stringify(e.sheets.MARK_ATTEMPTS.data);
  e.sheets.MARK_ATTEMPTS.appendRow = () => { throw new Error('APPEND_FAIL'); };
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000100', 80, base(60)), ch('ENR-000003', 'ASD-000101', 5)]).code, 'SERVER_ERROR');
  eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), b); eq(e.audit().map(a => a.action), ['MARK_UPDATED', 'MARK_ROLLBACK']);
});
t('Header MARK_ATTEMPTS tiada lajur wajib → SERVER_ERROR (gagal-tutup), tiada tulis', () => {
  const e = world({ tweak: s => { s.MARK_ATTEMPTS[0][MH.indexOf('entry_status')] = 'status_entri'; } }); const b = e.snap();
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]).code, 'SERVER_ERROR'); eq(e.snap() === b, true);
});
t('Susunan lajur berbeza dan lajur tambahan: baris baharu mengikut nama lajur (bukan kedudukan)', () => {
  const e = world({ tweak: s => { s.MARK_ATTEMPTS.forEach((r, i) => { r.unshift(i === 0 ? 'lajur_tambahan' : 'x'); }); } });
  eq(e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 41)]).ok, true);
  const d = e.sheets.MARK_ATTEMPTS.data; const row = d[d.length - 1]; const h = d[0];
  eq([row[h.indexOf('lajur_tambahan')], row[h.indexOf('enrolment_id')], row[h.indexOf('numeric_score')], row[h.indexOf('mark_attempt_id')]], ['', 'ENR-000003', 41, 'MAT-000007']);
  eq(row.length, h.length); eq(Array.from(row).every(v => v !== undefined && v !== null), true); // tiada sel undefined (appendRow GAS boleh menolak)
});
t('ID MAT dikira dari nilai tertinggi (bukan bilangan baris): baris dengan ID luar format tidak mengganggu', () => {
  const e = world({ tweak: s => { s.MARK_ATTEMPTS.push(mrow('MAT-000050', 'ENR-000005', 'ASD-000100', 1, 1, '', 'TRUE'), mrow('LAIN-9', 'ENR-000005', 'ASD-000102', 1, '', '', 'TRUE')); } });
  e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]); eq(e.marks().slice(-1)[0].mark_attempt_id, 'MAT-000051');
});

/* ───────── Privasi dan pendedahan ───────── */
t('Respons dan audit tidak memuat IC, nama, matrik, sesi atau emel; audit tidak bermula dengan aksara formula', () => {
  const e = world(); const r = e.set('T', A3, 'C07', [ch('ENR-000003', 'ASD-000101', 5)]);
  const text = JSON.stringify(r) + JSON.stringify(e.audit().map(a => [a.old_value, a.new_value, a.reason]));
  eq(/IC\d|P TIGA|M3|@gmail|sessionToken|SYSTEM_BOOTSTRAP/.test(text), false);
  e.audit().forEach(a => ['old_value', 'new_value', 'reason', 'entity_id'].forEach(k => eq(/^[=+\-@]/.test(String(a[k])), false, k)));
  eq(Object.keys(r).sort(), ['at', 'ok', 'results']);
});

/* ───────── grid.get: bendera edit ───────── */
t('grid.get memulangkan edit {on, why}: WRITE_DISABLED / CLASS_CLOSED / on=true', () => {
  eq(world({ gate: '' }).grid('T', A3, 'C07').edit, { on: false, why: 'WRITE_DISABLED' });
  eq(world().grid('T', A1, 'C07').edit, { on: false, why: 'CLASS_CLOSED' });
  eq(world().grid('T', A3, 'C07').edit, { on: true, why: '' });
  eq(world({ gate: A2 }).grid('T', A3, 'C07').edit.on, false);
});
t('Aksi marks.set tidak mengganggu aksi lain; aksi tidak dikenali kekal BAD_REQUEST', () => {
  const e = world(); eq(e.call('T', 'me').ok, true); eq(e.call('T', 'marks.nope').code, 'BAD_REQUEST'); eq(e.call('T', 'users.list').code, 'FORBIDDEN');
});

finish();
