// Ujian backend: data akademik BACA SAHAJA (catalog.get, grid.get) dengan Google palsu (MOCK).
// Jalankan: node tests/catalog.test.js   | Mutasi: ERPK_CODE_GS=/laluan/Code.mutan.gs node tests/catalog.test.js
const { freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');

const SUB = { S: '100000000000000000001', T: '100000000000000000002', A: '100000000000000000003', X: '100000000000000000004' };
const IC = ['010203-04-0506', '020304-05-0607', '030405-06-0708', '040506-07-0809'];

const CLASSES = [['class_id', 'class_code', 'class_name', 'intake_code', 'academic_year', 'status', 'created_by'],
  ['CLS-000001', 'A1', 'A1', 'OGOS_2024', '2024', 'ARCHIVED', 'S'],
  ['CLS-000002', 'A2', 'A2', 'JULAI_2025', '2025', 'ACTIVE', 'S'],
  ['CLS-000003', 'A3', 'A3', 'JULAI_2026', '2026', 'ACTIVE', 'S']];
const UNITS = [['academic_unit_id', 'academic_group', 'unit_code', 'unit_name', 'sequence', 'version', 'status'],
  ['AU-000014', 'MODUL_TERAS', 'C07', 'LAKSANA OPERASI PUSAT PENETASAN POLTRI', 7, 1, 'ACTIVE'],
  ['AU-000004', 'TVET', 'SAINS_PERTANIAN', 'Sains Pertanian', 1, 1, 'ACTIVE'],
  ['AU-000008', 'MODUL_TERAS', 'C01', 'LAKSANA PENYELENGGARAAN LADANG POLTRI', 1, 1, 'ACTIVE'],
  ['AU-000001', 'CORE_ABILITIES', 'LEVEL1', 'Level 1', 1, 1, 'ACTIVE'],
  ['AU-000030', 'MODUL_TERAS', 'C03', 'UNIT C03', 9, 1, 'ACTIVE'],
  ['AU-000031', 'MODUL_TERAS', 'C04', 'UNIT C04', 3, 1, 'ACTIVE'],
  ['AU-000099', 'MODUL_TERAS', 'C99', 'TIDAK AKTIF', 99, 1, 'INACTIVE']];
const DEFS = [['assessment_definition_id', 'academic_unit_id', 'assessment_type', 'item_no', 'display_label', 'value_type', 'max_score', 'required', 'sequence', 'rule_version', 'status'],
  ['ASD-000103', 'AU-000014', 'PR', 1, 'PR 1', 'NUMERIC', 100, 'TRUE', 4, 1, 'ACTIVE'],
  ['ASD-000100', 'AU-000014', 'KT', 1, 'KT 1', 'NUMERIC', 100, 'TRUE', 1, 1, 'ACTIVE'],
  ['ASD-000102', 'AU-000014', 'KK', 1, 'KK 1', 'STATUS', '', 'TRUE', 3, 1, 'ACTIVE'],
  ['ASD-000101', 'AU-000014', 'KT', 2, 'KT 2', 'NUMERIC', 100, 'TRUE', 2, 1, 'ACTIVE'],
  ['ASD-000104', 'AU-000014', 'KT', 3, 'KT 3', 'NUMERIC', 100, 'TRUE', 5, 1, 'INACTIVE'],
  ['ASD-000200', 'AU-000008', 'KT', 1, 'C01 KT 1', 'NUMERIC', 100, 'TRUE', 1, 1, 'ACTIVE']];
const STUDENTS = [['student_id', 'matrix_number', 'official_name', 'ic_number', 'status', 'created_by'],
  ['STU-000001', '0825-0376', 'PELAJAR SATU', IC[0], 'ACTIVE', 'S'],
  ['STU-000002', '0825-0377', 'PELAJAR DUA', IC[1], 'WITHDRAWN', 'S'],
  ['STU-000003', '0726-0388', 'PELAJAR TIGA', IC[2], 'ACTIVE', 'S'],
  ['STU-000004', '0824-0353', 'PELAJAR EMPAT', IC[3], 'GRADUATED', 'S']];
const ENROLS = [['enrolment_id', 'student_id', 'class_id', 'enrolment_status', 'start_date', 'end_date', 'display_order'],
  ['ENR-000001', 'STU-000001', 'CLS-000002', 'ACTIVE', '', '', 2],
  ['ENR-000002', 'STU-000002', 'CLS-000002', 'WITHDRAWN', '', '', 1],
  ['ENR-000003', 'STU-000003', 'CLS-000003', 'ACTIVE', '', '', 1],
  ['ENR-000004', 'STU-000004', 'CLS-000001', 'COMPLETED', '', '', 1]];
const MARKS = [['mark_attempt_id', 'enrolment_id', 'assessment_definition_id', 'attempt_no', 'numeric_score', 'status_value', 'active_for_calculation', 'entry_status', 'entered_by', 'entered_at', 'updated_by', 'updated_at'],
  ['MAT-1', 'ENR-000001', 'ASD-000100', 1, 40, '', 'FALSE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:18:00+08:00'],
  ['MAT-2', 'ENR-000001', 'ASD-000100', 2, '70', '', true, 'SAVED', 'x', 'x', 'x', '2026-08-12T09:00:00+08:00'],
  ['MAT-3', 'ENR-000001', 'ASD-000101', 1, 0, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:19:00+08:00'],
  ['MAT-4', 'ENR-000001', 'ASD-000102', 1, '', 'TELAH_DINILAI', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:20:00+08:00'],
  ['MAT-5', 'ENR-000001', 'ASD-000103', 1, '', '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:21:00+08:00'],
  ['MAT-6', 'ENR-000002', 'ASD-000100', 1, 150, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:22:00+08:00'],
  ['MAT-7', 'ENR-000002', 'ASD-000101', 1, '/', '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:23:00+08:00'],
  ['MAT-8', 'ENR-000002', 'ASD-000102', 1, '', '/', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:24:00+08:00'],
  ['MAT-9', 'ENR-000003', 'ASD-000100', 1, 55, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:25:00+08:00'],
  ['MAT-10', 'ENR-000001', 'ASD-000200', 1, 99, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:26:00+08:00'],
  ['MAT-11', 'ENR-000004', 'ASD-000100', 1, 88, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:27:00+08:00'],
  ['MAT-14', 'ENR-000004', 'ASD-000101', 1, 33, '', 'TRUE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:28:00+08:00'],
  ['MAT-15', 'ENR-000004', 'ASD-000101', 2, 99, '', 'FALSE', 'SAVED', 'x', 'x', 'x', '2026-08-11T21:29:00+08:00']];
const RPK = [['rpk_record_id', 'enrolment_id', 'rpk_status', 'rpk_version', 'locked'],
  ['RPK-1', 'ENR-000001', 'FINAL', 1, 'TRUE'],
  ['RPK-2', 'ENR-000003', 'DRAFT', 1, 'FALSE']];

const clone = a => a.map(r => r.slice());
function world(tweak) {
  const sheets = { CLASSES: clone(CLASSES), ACADEMIC_UNITS: clone(UNITS), ASSESSMENT_DEFINITIONS: clone(DEFS), STUDENTS: clone(STUDENTS),
    ENROLMENTS: clone(ENROLS), MARK_ATTEMPTS: clone(MARKS), RPK_STATUS: clone(RPK) };
  if (tweak) tweak(sheets);
  const rows = [
    userRow({ user_id: 'USR-000001', google_subject_id: SUB.S, email: 's@gmail.com', display_name: 'Super', role_code: 'SUPERADMIN' }),
    userRow({ user_id: 'USR-000002', google_subject_id: SUB.T, email: 't@gmail.com', display_name: 'Cikgu', role_code: 'TEACHER' }),
    userRow({ user_id: 'USR-000003', google_subject_id: SUB.A, email: 'a@gmail.com', display_name: 'Admin', role_code: 'ADMIN' }),
    userRow({ user_id: 'USR-000004', google_subject_id: SUB.X, email: 'x@gmail.com', display_name: 'Tak aktif', role_code: 'TEACHER' })
  ];
  const claims = { [tok('S')]: claimsFor('s@gmail.com', SUB.S), [tok('T')]: claimsFor('t@gmail.com', SUB.T),
    [tok('A')]: claimsFor('a@gmail.com', SUB.A), [tok('X')]: claimsFor('x@gmail.com', SUB.X) };
  const env = freshEnv(rows, claims, { extraSheets: sheets });
  const login = k => post(env.ctx, { action: 'login', idToken: tok(k) }).sessionToken;
  env.S = { S: login('S'), T: login('T'), A: login('A'), X: login('X') };
  env.call = (as, action, body = {}) => post(env.ctx, Object.assign({ action, sessionToken: env.S[as] || as }, body));
  env.grid = (as, classId, unitCode) => env.call(as, 'grid.get', { classId, unitCode });
  env.snap = () => JSON.stringify([env.sheets.USERS.data, env.sheets.AUDIT_LOG.data, ...Object.keys(sheets).map(n => env.sheets[n].data)]);
  return env;
}

/* ───────── Sesi dan peranan (pilihan B: semua peranan aktif nampak semua kelas) ───────── */
t('Tanpa token atau token rawak → SESSION_INVALID untuk catalog.get dan grid.get', () => {
  const e = world();
  eq(post(e.ctx, { action: 'catalog.get' }).code, 'SESSION_INVALID');
  eq(post(e.ctx, { action: 'grid.get', classId: 'CLS-000002', unitCode: 'C07' }).code, 'SESSION_INVALID');
  eq(e.call('f'.repeat(64), 'catalog.get').code, 'SESSION_INVALID');
  eq(e.grid('f'.repeat(64), 'CLS-000002', 'C07').code, 'SESSION_INVALID');
});
t('Ketiga-tiga peranan (TEACHER, ADMIN, SUPERADMIN) boleh catalog.get dan grid.get', () => {
  const e = world();
  ['T', 'A', 'S'].forEach(k => { eq(e.call(k, 'catalog.get').ok, true, k); eq(e.grid(k, 'CLS-000002', 'C07').ok, true, k); });
});
t('Pengguna dinyahaktifkan selepas log masuk → sesi tidak sah serta-merta', () => {
  const e = world(); eq(e.call('X', 'catalog.get').ok, true);
  e.sheets.USERS.data[4][5] = 'INACTIVE';
  eq(e.call('X', 'catalog.get').code, 'SESSION_INVALID'); eq(e.grid('X', 'CLS-000002', 'C07').code, 'SESSION_INVALID');
});

/* ───────── catalog.get ───────── */
t('catalog.get: semua kelas (termasuk ARCHIVED) disusun ikut ID, dengan medan senarai putih sahaja', () => {
  const r = world().call('T', 'catalog.get');
  eq(r.classes.map(c => c.code), ['A1', 'A2', 'A3']);
  eq(r.classes[0], { classId: 'CLS-000001', code: 'A1', name: 'A1', intake: 'OGOS_2024', year: '2024', status: 'ARCHIVED' });
  eq(Object.keys(r).sort(), ['classes', 'ok', 'units']);
});
t('catalog.get: unit TIDAK AKTIF disingkirkan; susunan kumpulan Core Abilities, TVET, Modul Teras kemudian jujukan', () => {
  const r = world().call('T', 'catalog.get');
  eq(r.units.map(u => u.code), ['LEVEL1', 'SAINS_PERTANIAN', 'C01', 'C04', 'C07', 'C03']); // C04 (jujukan 3) mendahului C03 (jujukan 9)
  eq(r.units[4], { unitId: 'AU-000014', group: 'MODUL_TERAS', code: 'C07', name: 'LAKSANA OPERASI PUSAT PENETASAN POLTRI', sequence: 7 });
});

/* ───────── grid.get ───────── */
t('grid.get: item unit dipilih sahaja, ACTIVE sahaja, ikut jujukan', () => {
  const r = world().grid('T', 'CLS-000002', 'C07');
  eq(r.items.map(i => i.id), ['ASD-000100', 'ASD-000101', 'ASD-000102', 'ASD-000103']);
  eq(r.items[2], { id: 'ASD-000102', type: 'KK', no: 1, label: 'KK 1', valueType: 'STATUS', max: 0, required: true });
  eq(r.unit, { unitId: 'AU-000014', group: 'MODUL_TERAS', code: 'C07', name: 'LAKSANA OPERASI PUSAT PENETASAN POLTRI' });
  eq(r.cls.code, 'A2');
});
t('grid.get: pelajar hanya dari kelas itu, ikut display_order, termasuk yang WITHDRAWN dengan statusnya', () => {
  const r = world().grid('T', 'CLS-000002', 'C07');
  eq(r.students.map(s => s.enrolmentId), ['ENR-000002', 'ENR-000001']);
  eq(r.students[0], { enrolmentId: 'ENR-000002', studentId: 'STU-000002', matrix: '0825-0377', name: 'PELAJAR DUA', status: 'WITHDRAWN' });
});
t('grid.get: attempt 2 yang aktif dipilih (n=2, jumlah percubaan t=2), skor teks "70" jadi nombor 70', () => {
  const m = world().grid('T', 'CLS-000002', 'C07').marks['ENR-000001']['ASD-000100'];
  eq(m, { s: 70, k: '', n: 2, t: 2 });
});
t('grid.get: sifar kekal 0 (bukan kosong); sel kosong ada tetapi s=null', () => {
  const r = world().grid('T', 'CLS-000002', 'C07').marks['ENR-000001'];
  eq(r['ASD-000101'].s, 0); eq(r['ASD-000103'], { s: null, k: '', n: 1, t: 1 });
});
t('grid.get: status KK sah dipulangkan; tiada pengiraan markah', () => {
  const r = world().grid('T', 'CLS-000002', 'C07');
  eq(r.marks['ENR-000001']['ASD-000102'], { s: null, k: 'TELAH_DINILAI', n: 1, t: 1 });
  eq(Object.keys(r).sort(), ['cls', 'edit', 'items', 'marks', 'ok', 'rpk', 'students', 'unit', 'updatedAt']);
});
t('grid.get: nilai tidak dikenali TIDAK dinormalkan senyap: lebih max, "/" pada skor dan "/" pada status ditanda bad', () => {
  const m = world().grid('T', 'CLS-000002', 'C07').marks['ENR-000002'];
  eq(m['ASD-000100'].bad, true); eq(m['ASD-000100'].s, 150);
  eq(m['ASD-000101'].bad, true); eq(m['ASD-000101'].s, null);
  eq(m['ASD-000102'].bad, true); eq(m['ASD-000102'].k, '/');
});
t('grid.get: markah kelas lain dan unit lain tidak bocor', () => {
  const r = world().grid('T', 'CLS-000002', 'C07');
  eq(Object.keys(r.marks).sort(), ['ENR-000001', 'ENR-000002']);
  eq(Object.keys(r.marks['ENR-000001']).sort(), ['ASD-000100', 'ASD-000101', 'ASD-000102', 'ASD-000103']);
  eq(JSON.stringify(r).includes('ASD-000200'), false); eq(JSON.stringify(r).includes('ENR-000003'), false);
});
t('grid.get: kelas ARCHIVED (A1) boleh dibaca sebagai rujukan', () => {
  const r = world().grid('T', 'CLS-000001', 'C07');
  eq(r.ok, true); eq(r.students.map(s => s.status), ['COMPLETED']); eq(r.marks['ENR-000004']['ASD-000100'].s, 88);
});
t('grid.get: status RPK hanya untuk pelajar kelas itu yang ada rekod (RPK kelas lain tidak bocor)', () => {
  const e = world();
  eq(e.grid('T', 'CLS-000002', 'C07').rpk, { 'ENR-000001': { status: 'FINAL', locked: true } });
  eq(e.grid('T', 'CLS-000003', 'C07').rpk, { 'ENR-000003': { status: 'DRAFT', locked: false } });
});
t('grid.get: attempt bukan aktif tidak dipilih walaupun nombornya lebih tinggi (aktif=attempt 1, t=2)', () => {
  const m = world().grid('T', 'CLS-000001', 'C07').marks['ENR-000004']['ASD-000101'];
  eq(m, { s: 33, k: '', n: 1, t: 2 });
});
t('grid.get: updatedAt = nilai updated_at terbesar dalam markah yang dipulangkan sahaja', () => {
  eq(world().grid('T', 'CLS-000002', 'C07').updatedAt, '2026-08-12T09:00:00+08:00');
});
t('grid.get: updated_at sebagai objek Date (Sheets menukar tarikh) → ISO UTC, dibanding ikut masa bukan teks; Date rosak diabaikan', () => {
  const e = world(s => s.MARK_ATTEMPTS.forEach(r => {
    if (r[0] === 'MAT-3') r[11] = new Date('2026-08-12T05:00:00Z'); // 05:00Z lebih lewat daripada teks 09:00+08:00 (=01:00Z) walaupun teksnya lebih kecil
    if (r[0] === 'MAT-5') r[11] = new Date('tidak-sah');
  }));
  eq(e.grid('T', 'CLS-000002', 'C07').updatedAt, '2026-08-12T05:00:00.000Z');
});
t('grid.get: dua attempt aktif (data tidak konsisten) → attempt_no tertinggi dipilih', () => {
  const e = world(s => s.MARK_ATTEMPTS.push(['MAT-12', 'ENR-000003', 'ASD-000101', 3, 11, '', 'TRUE', 'SAVED', 'x', 'x', 'x', 'u'],
    ['MAT-13', 'ENR-000003', 'ASD-000101', 2, 22, '', 'TRUE', 'SAVED', 'x', 'x', 'x', 'u']));
  const m = e.grid('T', 'CLS-000003', 'C07').marks['ENR-000003']['ASD-000101'];
  eq([m.s, m.n, m.t], [11, 3, 2]);
});
t('grid.get: pendaftaran tanpa rekod pelajar → nama kosong, tidak ranap', () => {
  const e = world(s => { s.STUDENTS.splice(2, 1); });
  const r = e.grid('T', 'CLS-000002', 'C07'); eq(r.ok, true); eq(r.students[0].name, ''); eq(r.students[0].matrix, '');
});

/* ───────── Privasi: nombor IC tidak pernah keluar ───────── */
t('Nombor IC dan lajur ic_number tidak ada dalam sebarang respons (semua kelas)', () => {
  const e = world();
  ['CLS-000001', 'CLS-000002', 'CLS-000003'].forEach(c => {
    const text = JSON.stringify(e.grid('S', c, 'C07'));
    IC.forEach(ic => eq(text.includes(ic), false, ic)); eq(/ic_number|"ic"/i.test(text), false);
  });
  const cat = JSON.stringify(e.call('S', 'catalog.get')); IC.forEach(ic => eq(cat.includes(ic), false));
});
t('Nombor IC tidak pernah dibaca ke dalam objek: tiada lajur ic dalam DATA_COLS (pertahanan berlapis)', () => {
  const cols = world().ctx.DATA_COLS; eq(Object.values(cols).some(l => l.some(c => /^ic|ic_number/i.test(c))), false);
  eq(cols.STUDENTS, ['student_id', 'matrix_number', 'official_name', 'status']);
});
t('Lajur lain (created_by, google subject, emel pengguna) tidak bocor melalui respons data', () => {
  const text = JSON.stringify(world().grid('S', 'CLS-000002', 'C07'));
  eq(/created_by|google_subject|@gmail\.com|SYSTEM_BOOTSTRAP/.test(text), false);
});

/* ───────── Input tidak sah ───────── */
t('grid.get: classId / unitCode tidak sah → BAD_REQUEST dengan nama medan', () => {
  const e = world();
  [undefined, null, 5, ['CLS-000002'], { a: 1 }, 'cls-000002', 'CLS-00002', 'CLS-000002;x', 'CLS-000002 ', '../x', ''].forEach(v => {
    const r = e.grid('T', v, 'C07'); eq([r.code, r.field], ['BAD_REQUEST', 'classId'], JSON.stringify(v));
  });
  [undefined, null, 7, ['C07'], 'c07', 'C07 ', 'C-07', 'A'.repeat(31), "C07'", ''].forEach(v => {
    const r = e.grid('T', 'CLS-000002', v); eq([r.code, r.field], ['BAD_REQUEST', 'unitCode'], JSON.stringify(v));
  });
});
t('grid.get: kelas atau unit tidak wujud, atau unit TIDAK AKTIF → NOT_FOUND', () => {
  const e = world();
  eq([e.grid('T', 'CLS-000009', 'C07').code, e.grid('T', 'CLS-000009', 'C07').field], ['NOT_FOUND', 'classId']);
  eq([e.grid('T', 'CLS-000002', 'C55').code, e.grid('T', 'CLS-000002', 'C55').field], ['NOT_FOUND', 'unitCode']);
  eq(e.grid('T', 'CLS-000002', 'C99').code, 'NOT_FOUND');
});

/* ───────── BACA SAHAJA dan gagal-tutup ───────── */
t('Semua panggilan data tidak mengubah sebarang sheet dan tidak menulis AUDIT_LOG', () => {
  const e = world(); const before = e.snap();
  e.call('T', 'catalog.get'); e.grid('T', 'CLS-000002', 'C07'); e.grid('T', 'CLS-000009', 'C07'); e.grid('T', 'x', 'C07');
  eq(e.snap() === before, true);
});
t('Lajur wajib tiada dalam sheet → SERVER_ERROR (gagal-tutup, tiada teka), bukan data separuh', () => {
  const e = world(s => { s.ENROLMENTS[0][6] = 'urutan'; });
  const r = e.grid('T', 'CLS-000002', 'C07'); eq([r.ok, r.code], [false, 'SERVER_ERROR']);
  const e2 = world(s => { s.CLASSES[0][1] = 'kod'; }); eq(e2.call('T', 'catalog.get').code, 'SERVER_ERROR');
});
t('Tab data tiada → SERVER_ERROR, bukan ranap tanpa kod', () => {
  const e = world(); delete e.sheets.MARK_ATTEMPTS;
  eq(e.grid('T', 'CLS-000002', 'C07').code, 'SERVER_ERROR');
});
t('Aksi baharu tidak mengganggu aksi lama (me, users.list masih berfungsi)', () => {
  const e = world(); eq(e.call('T', 'me').ok, true); eq(e.call('S', 'users.list').ok, true); eq(e.call('T', 'users.list').code, 'FORBIDDEN');
});

finish();
