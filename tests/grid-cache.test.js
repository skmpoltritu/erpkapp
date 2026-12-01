// Ujian grid/cache menggunakan Google palsu dan data sintetik sahaja.
// --measure melapor bilangan panggilan, BUKAN latensi Google sebenar.
// Interleaving di bawah disimulasi; ia BUKAN bukti eksekusi Google bertindih.
const crypto = require('crypto');
const { freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');
const C1 = 'CLS-000101', C2 = 'CLS-000102', E1 = 'ENR-000001', D1 = 'ASD-000001';
const numId = (prefix, n) => prefix + '-' + String(n).padStart(6, '0');
const base = (s = null, k = '') => ({ s, k });
const change = (v, b = base(60), e = E1, d = D1) => ({ e, d, v, b });
const MH = ['mark_attempt_id', 'enrolment_id', 'assessment_definition_id', 'attempt_no', 'numeric_score', 'status_value',
  'active_for_calculation', 'entry_status', 'entered_by', 'entered_at', 'updated_by', 'updated_at', 'source', 'notes'];
const mark = (id, e, d, n, s, k = '', active = true) => [numId('MAT', id), e, d, n, s, k, active, 'SAVED', 'MOCK', 'x', 'MOCK', '2026-01-01T00:00:00Z', 'MOCK', ''];

function world(count = 12) {
  const sheets = {
    CLASSES: [['class_id', 'class_code', 'class_name', 'intake_code', 'academic_year', 'status'],
      [C1, 'UJIAN1', 'Kelas tiruan 1', 'MOCK', '2026', 'ACTIVE'], [C2, 'UJIAN2', 'Kelas tiruan 2', 'MOCK', '2026', 'ACTIVE']],
    ACADEMIC_UNITS: [['academic_unit_id', 'academic_group', 'unit_code', 'unit_name', 'sequence', 'status'],
      ['AU-000001', 'MODUL_TERAS', 'C01', 'Unit tiruan 1', 1, 'ACTIVE'], ['AU-000002', 'MODUL_TERAS', 'C02', 'Unit tiruan 2', 2, 'ACTIVE']],
    ASSESSMENT_DEFINITIONS: [['assessment_definition_id', 'academic_unit_id', 'assessment_type', 'item_no', 'display_label', 'value_type', 'max_score', 'required', 'sequence', 'status']],
    STUDENTS: [['student_id', 'matrix_number', 'official_name', 'ic_number', 'status']],
    ENROLMENTS: [['enrolment_id', 'student_id', 'class_id', 'enrolment_status', 'display_order']],
    MARK_ATTEMPTS: [MH],
    RPK_STATUS: [['enrolment_id', 'rpk_status', 'locked'], [E1, 'DRAFT', false]]
  };
  for (let j = 1; j <= 23; j++) sheets.ASSESSMENT_DEFINITIONS.push([numId('ASD', j), 'AU-000001', j === 23 ? 'KK' : 'KT',
    j, 'Item ' + j, j === 23 ? 'STATUS' : 'NUMERIC', j === 23 ? '' : 100, true, j, 'ACTIVE']);
  sheets.ASSESSMENT_DEFINITIONS.push(['ASD-000024', 'AU-000002', 'KT', 1, 'Item unit lain', 'NUMERIC', 100, true, 1, 'ACTIVE']);
  let id = 0;
  for (let i = 1; i <= count + 1; i++) {
    const e = numId('ENR', i), s = numId('STU', i);
    sheets.STUDENTS.push([s, 'MOCK-' + i, 'PELAJAR UJIAN ' + i, 'IC_CANARY_' + i, 'ACTIVE']);
    sheets.ENROLMENTS.push([e, s, i <= count ? C1 : C2, 'ACTIVE', i]);
    for (let j = 1; j <= 23; j++) sheets.MARK_ATTEMPTS.push(mark(++id, e, numId('ASD', j), 1, j === 23 ? '' : 40, j === 23 ? 'BELUM_DINILAI' : ''));
  }
  sheets.MARK_ATTEMPTS[1][6] = false;
  sheets.MARK_ATTEMPTS.push(mark(++id, E1, D1, 2, 60), mark(++id, E1, 'ASD-000024', 1, 90));
  const props = { MARKS_WRITE_CLASSES: C1 + ',' + C2 };
  const env = freshEnv(['TEACHER', 'ADMIN', 'SUPERADMIN'].map((role, i) => userRow({
    user_id: numId('USR', i + 1), google_subject_id: 'mock-sub-' + i, email: 'mock' + i + '@example.com', role_code: role
  })), Object.fromEntries([0, 1, 2].map(i => [tok(i), claimsFor('mock' + i + '@example.com', 'mock-sub-' + i)])), { extraSheets: sheets, props });
  env.sessions = [0, 1, 2].map(i => post(env.ctx, { action: 'login', idToken: tok(i) }).sessionToken);
  env.grid = (classId = C1, unitCode = 'C01', as = 0) => post(env.ctx, { action: 'grid.get', sessionToken: env.sessions[as], classId, unitCode });
  env.set = (changes = [change(70)]) => post(env.ctx, { action: 'marks.set', sessionToken: env.sessions[0], classId: C1, unitCode: 'C01', changes });
  env.props = props;
  env.resetReads = () => { Object.values(env.sheets).forEach(s => { s.reads.length = 0; }); env.metrics.opens = 0; };
  env.stats = () => ({ opens: env.metrics.opens, reads: Object.fromEntries(Object.entries(env.sheets).map(([n, s]) => [n, s.reads.length])) });
  env.key = 'GRID_v1:' + C1 + ':C01';
  env.current = () => env.sheets.MARK_ATTEMPTS.data.find(r => r[1] === E1 && r[2] === D1 && r[3] === 2);
  env.score = r => r.marks[E1][D1].s;
  env.resetReads();
  return env;
}

if (process.argv.includes('--measure')) {
  const e = world();
  const cold = e.grid(), coldCalls = e.stats(); e.resetReads();
  const warm = e.grid(), warmCalls = e.stats();
  console.log(JSON.stringify({ mock: true, students: cold.students.length, items: cold.items.length, cold: coldCalls, warm: warmCalls,
    equal: JSON.stringify(cold) === JSON.stringify(warm), contractHash: crypto.createHash('sha256').update(JSON.stringify(cold)).digest('hex') }));
  process.exit(cold.ok && warm.ok ? 0 : 1);
}

t('12 pelajar x 23 item: kontrak API, attempt 2 dan sifar kekal sama pada cache hit', () => {
  const e = world(); e.current()[4] = 0;
  const cold = e.grid(), warm = e.grid();
  eq([cold.students.length, cold.items.length, e.score(cold)], [12, 23, 0]); eq(cold, warm);
  eq(cold.marks[E1][D1], { s: 0, k: '', n: 2, t: 2 });
  eq(Object.keys(warm).sort(), ['cls', 'edit', 'items', 'marks', 'ok', 'rpk', 'students', 'unit', 'updatedAt']);
});
t('Cache hit hanya membaca USERS, CLASSES dan ACADEMIC_UNITS; fail dibuka dua kali, tiada kunci tambahan', () => {
  const e = world(); eq(e.grid().ok, true); e.resetReads(); const attempts = e.locks.tries;
  eq(e.grid().ok, true); const s = e.stats();
  eq(s.opens, 2); eq(Object.entries(s.reads).filter(([, n]) => n).map(([n]) => n).sort(), ['ACADEMIC_UNITS', 'CLASSES', 'USERS']);
  eq(s.reads.USERS, 1); eq(e.locks.tries, attempts);
});
t('Bilangan bacaan cold tidak meningkat mengikut bilangan pelajar (1, 12, 120)', () => {
  const calls = [1, 12, 120].map(n => { const e = world(n); eq(e.grid().students.length, n); return e.stats(); });
  eq(calls[0], calls[1]); eq(calls[1], calls[2]);
});
t('TTL cache 30 saat; perubahan sumber terlihat selepas tamat tempoh', () => {
  const e = world(); e.grid(); eq(e.cache.ttls.get(e.key), 30); e.current()[4] = 71;
  e.cache.advance(29); eq(e.score(e.grid()), 60); e.cache.advance(1); eq(e.score(e.grid()), 71);
});
t('Cache dibuang awal oleh Google: muat semula daripada sumber', () => {
  const e = world(); e.grid(); e.cache.delete(e.key); e.current()[4] = 72; eq(e.score(e.grid()), 72);
});
t('Cache rosak, bentuk salah atau unit ID berubah: tidak digunakan', () => {
  for (const raw of ['{rosak', 'null', JSON.stringify({ unitId: 'AU-000001', grid: {} })]) {
    const e = world(); e.cache.set(e.key, raw); eq(e.score(e.grid()), 60);
  }
  const e = world(); e.grid(); e.sheets.ACADEMIC_UNITS.data[1][0] = 'AU-000099'; eq(e.grid().items, []);
});
t('Kelas dan unit diasingkan: tiada markah atau pelajar silang dalam cache', () => {
  const e = world(); const a = e.grid(), b = e.grid(C2), c = e.grid(C1, 'C02');
  eq(a.students.length, 12); eq(b.students.length, 1); eq(c.items.map(i => i.id), ['ASD-000024']);
  eq(Object.keys(a.marks).includes('ENR-000013'), false); eq(Object.keys(c.marks[E1]), ['ASD-000024']);
  eq(e.grid(), a); eq(e.grid(C2), b); eq(e.grid(C1, 'C02'), c);
});
t('Cache warm tidak memintas sesi: token rawak, INACTIVE, peranan tidak sah dan subject bertukar ditolak', () => {
  for (const [col, value] of [[5, 'INACTIVE'], [4, 'OWNER'], [1, 'subject-lain']]) {
    const e = world(); e.grid(); e.sheets.USERS.data[1][col] = value; e.resetReads();
    eq(e.grid().code, 'SESSION_INVALID'); eq(e.sheets.CLASSES.reads.length, 0);
  }
  const e = world(); e.grid();
  eq(post(e.ctx, { action: 'grid.get', sessionToken: 'z'.repeat(64), classId: C1, unitCode: 'C01' }).code, 'SESSION_INVALID');
});
t('edit dikira semula daripada peranan semasa; respons SUPERADMIN tidak dipinjam oleh TEACHER', () => {
  const e = world(); e.ctx.canEnterMarks_ = user => user.role_code === 'SUPERADMIN';
  eq(e.grid(C1, 'C01', 2).edit.on, true); eq(e.grid().edit, { on: false, why: 'FORBIDDEN' });
  e.sheets.USERS.data[1][4] = 'SUPERADMIN'; eq(e.grid().edit.on, true);
  const raw = e.cache.get(e.key); eq(/sessionToken|google_subject|actor_|role_code|IC_CANARY|ic_number|example.com|"edit"/.test(raw), false);
  e.sessions.forEach(token => eq(raw.includes(token), false));
});
t('Pintu tulis ditutup ketika cache warm: edit ditutup serta-merta', () => {
  const e = world(); eq(e.grid().edit.on, true); e.props.MARKS_WRITE_CLASSES = ''; eq(e.grid().edit, { on: false, why: 'WRITE_DISABLED' });
});
t('Kelas diarkib atau unit dinyahaktif ketika warm: kawalan segar berkuat kuasa', () => {
  const e = world(); e.grid(); e.sheets.CLASSES.data[1][5] = 'ARCHIVED'; eq(e.grid().edit, { on: false, why: 'CLASS_CLOSED' });
  e.sheets.ACADEMIC_UNITS.data[1][5] = 'INACTIVE'; eq(e.grid().code, 'NOT_FOUND');
});
t('Nilai IC tidak dibaca langsung, termasuk jika susunan lajur STUDENTS berubah', () => {
  for (const reorder of [false, true]) for (const busy of [false, true]) {
    const e = world(), s = e.sheets.STUDENTS; e.locks.tryResult = !busy;
    if (reorder) s.data.forEach(r => { r.unshift(r.pop()); }); // status di hadapan, IC di hujung
    const ic = s.data[0].indexOf('ic_number');
    s.data.slice(1).forEach(r => Object.defineProperty(r, ic, { get() { throw new Error('IC_READ'); } }));
    eq(e.grid().ok, true); eq(e.grid().ok, true);
    s.reads.filter(r => r.row > 1).forEach(r => eq(r.col <= ic + 1 && r.col + r.cols > ic + 1, false));
  }
});
t('Lajur STUDENTS wajib hilang: gagal sebelum membaca nilai pelajar, tiada cache ralat', () => {
  const e = world(); e.sheets.STUDENTS.data[0][4] = 'status_salah';
  eq(e.grid().code, 'SERVER_ERROR'); eq(e.sheets.STUDENTS.reads.filter(r => r.row > 1).length, 0);
  eq(e.cache.has(e.key), false); eq(e.locks.acquired, e.locks.release);
});
t('Payload UTF-8 melebihi had: respons masih lengkap, cache dilangkau', () => {
  const e = world(); e.sheets.STUDENTS.data.slice(1).forEach(r => { r[2] = '漢'.repeat(4000); });
  const r = e.grid(); eq(r.ok, true); eq(e.cache.has(e.key), false); eq(r.students[0].name.length, 4000);
  e.resetReads(); e.grid(); eq(e.sheets.MARK_ATTEMPTS.reads.length, 1);
});
t('Kegagalan cache get/put tidak menghalang bacaan sumber', () => {
  for (const method of ['get', 'put']) {
    const e = world(), original = e.ctx.CacheService.getScriptCache;
    e.ctx.CacheService.getScriptCache = () => { const c = original(); const f = c[method]; c[method] = (k, ...args) => {
      if (k.startsWith('GRID_')) throw new Error('CACHE_FAIL'); return f(k, ...args);
    }; return c; };
    eq(e.grid().ok, true); e.current()[4] = 73; eq(e.score(e.grid()), 73);
  }
});
t('UPDATE membatalkan cache sebelum menulis, semasa kunci dipegang; bacaan berikutnya segar', () => {
  const e = world(); e.grid(); const original = e.ctx.CacheService.getScriptCache;
  e.ctx.CacheService.getScriptCache = () => { const c = original(), remove = c.remove; c.remove = k => {
    if (k === e.key) { eq(e.locks.held, true); eq(e.current()[4], 60); } return remove(k);
  }; return c; };
  eq(e.set().results[0].r, 'OK'); eq(e.cache.has(e.key), false); eq(e.metrics.flushes, 1);
  eq(e.score(e.grid()), 70); eq(e.grid().marks[E1][D1].n, 2);
});
t('CREATE membatalkan cache dan sel kosong menjadi attempt 1', () => {
  const e = world(), data = e.sheets.MARK_ATTEMPTS.data;
  for (let i = data.length - 1; i > 0; i--) if (data[i][1] === E1 && data[i][2] === 'ASD-000002') data.splice(i, 1);
  eq(e.grid().marks[E1]['ASD-000002'], undefined);
  eq(e.set([change(55, base(), E1, 'ASD-000002')]).results[0].r, 'OK'); eq(e.cache.has(e.key), false);
  eq(e.grid().marks[E1]['ASD-000002'], { s: 55, k: '', n: 1, t: 1 });
});
t('CLEAR dan status KK membatalkan cache; kosong tidak menjadi sifar', () => {
  const e = world(); e.grid(); eq(e.set([change(null)]).results[0].r, 'OK'); eq(e.score(e.grid()), null);
  eq(e.set([change('TELAH_DINILAI', base(null, 'BELUM_DINILAI'), E1, 'ASD-000023')]).results[0].r, 'OK');
  eq(e.cache.has(e.key), false); eq(e.grid().marks[E1]['ASD-000023'].k, 'TELAH_DINILAI');
});
t('NOOP, CONFLICT dan REJECTED tidak mengubah markah atau membatalkan cache', () => {
  const e = world(); e.grid(); const raw = e.cache.get(e.key), before = JSON.stringify(e.sheets.MARK_ATTEMPTS.data);
  eq(e.set([change(60)]).results[0].r, 'NOOP');
  eq(e.set([change(80, base(10))]).results[0].r, 'CONFLICT');
  eq(e.set([change(101)]).results[0].r, 'REJECTED');
  eq(e.cache.get(e.key), raw); eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), before); eq(e.metrics.flushes, 0);
});
t('marks.set semak nilai sumber dan RPK segar walaupun snapshot cache lama', () => {
  const e = world(); e.grid(); e.current()[4] = 75;
  const r = e.set([change(80)]).results[0]; eq([r.r, r.cell.s], ['CONFLICT', 75]); eq(e.current()[4], 75);
  e.sheets.RPK_STATUS.data[1][1] = 'FINAL';
  eq(e.set([change(80, base(75))]).results[0].code, 'LOCKED'); eq(e.current()[4], 75);
});
t('Permintaan campuran OK/REJECTED: cache dibuang dan hanya perubahan sah disimpan', () => {
  const e = world(); e.grid();
  eq(e.set([change(70), change(101, base(40), E1, 'ASD-000002')]).results.map(r => r.r), ['OK', 'REJECTED']);
  eq(e.cache.has(e.key), false); const r = e.grid(); eq(e.score(r), 70); eq(r.marks[E1]['ASD-000002'].s, 40);
});
t('Audit gagal: rollback memulihkan nilai dan cache kekal kosong sehingga bacaan semula', () => {
  const e = world(); e.grid(); const before = JSON.stringify(e.sheets.MARK_ATTEMPTS.data);
  e.sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  eq(e.set().code, 'SERVER_ERROR'); eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), before); eq(e.cache.has(e.key), false);
  eq(e.metrics.flushes, 1); eq(e.score(e.grid()), 60); eq(e.locks.acquired, e.locks.release);
});
t('Invalidasi cache gagal: SERVER_ERROR sebelum sebarang mutasi atau audit markah', () => {
  const e = world(); e.grid(); const before = JSON.stringify(e.sheets.MARK_ATTEMPTS.data), audits = e.sheets.AUDIT_LOG.data.length;
  const original = e.ctx.CacheService.getScriptCache;
  e.ctx.CacheService.getScriptCache = () => { const c = original(), remove = c.remove; c.remove = k => {
    if (k === e.key) throw new Error('CACHE_REMOVE_FAIL'); return remove(k);
  }; return c; };
  eq(e.set().code, 'SERVER_ERROR'); eq(JSON.stringify(e.sheets.MARK_ATTEMPTS.data), before);
  eq(e.sheets.AUDIT_LOG.data.length, audits); eq(e.metrics.flushes, 0); eq(e.locks.acquired, e.locks.release);
});
t('Interleaving simulasi: cache diisi pembaca lain ketika menunggu; tidak baca tab besar semula', () => {
  const e = world(); e.grid(); const raw = e.cache.get(e.key); e.cache.delete(e.key); e.resetReads();
  e.locks.onTry = () => { delete e.locks.onTry; e.cache.set(e.key, raw); };
  eq(e.score(e.grid()), 60); eq(e.sheets.MARK_ATTEMPTS.reads.length, 0); eq(e.locks.acquired, e.locks.release);
});
t('Interleaving simulasi: writer selesai ketika reader menunggu; cache berisi nilai baharu', () => {
  const e = world();
  e.locks.onTry = () => { delete e.locks.onTry; eq(e.set().results[0].r, 'OK'); };
  eq(e.score(e.grid()), 70); eq(e.score(e.grid()), 70); eq(e.locks.acquired, e.locks.release);
});
t('Peranan dinyahaktif ketika writer menunggu: semak semula dalam kunci dan tolak', () => {
  const e = world(); e.grid(); const raw = e.cache.get(e.key);
  e.locks.onWait = () => { delete e.locks.onWait; e.sheets.USERS.data[1][5] = 'INACTIVE'; };
  eq(e.set().code, 'SESSION_INVALID'); eq(e.current()[4], 60); eq(e.cache.get(e.key), raw);
});
t('Perkhidmatan kunci melontar ralat sebenar: SERVER_ERROR, bukan timeout sibuk', () => {
  const e = world(); e.locks.onTry = () => { delete e.locks.onTry; throw new Error('LOCK_SERVICE_FAIL'); };
  eq(e.grid().code, 'SERVER_ERROR'); eq(e.cache.has(e.key), false); eq(e.grid().ok, true);
});
t('Input salah tidak sampai ke cache, dan kegagalan sumber tidak dicache', () => {
  const e = world(); eq(e.grid('../x').code, 'BAD_REQUEST'); eq(e.grid(C1, 'c01').code, 'BAD_REQUEST');
  const h = e.sheets.MARK_ATTEMPTS.data[0]; h[1] = 'enrolment_salah';
  eq(e.grid().code, 'SERVER_ERROR'); eq(e.cache.has(e.key), false); eq(e.locks.acquired, e.locks.release);
  h[1] = 'enrolment_id'; eq(e.grid().ok, true);
});


t('tryLock sibuk: grid sama kontrak, tunggu 2000 ms diminta, tiada cache put atau release kunci pihak lain', () => {
  const expected = world().grid(), e = world(); e.locks.tryResult = false; e.locks.held = true;
  let puts = 0;
  const original = e.ctx.CacheService.getScriptCache;
  e.ctx.CacheService.getScriptCache = () => { const c = original(), put = c.put; c.put = (k, ...args) => {
    if (k.startsWith('GRID_')) puts++; return put(k, ...args);
  }; return c; };
  eq(e.grid(), expected); eq(e.locks.tryTimeouts, [2000]); eq(e.locks.waitTimeouts, []);
  eq(e.cache.has(e.key), false); eq(puts, 0); eq(e.locks.acquired, 0); eq(e.locks.release, 0); eq(e.locks.held, true);
});
t('Fallback sibuk berulang membaca sumber semula dan tidak menyimpan snapshot', () => {
  const e = world(); e.locks.tryResult = false;
  eq(e.score(e.grid()), 60); e.current()[4] = 79; eq(e.score(e.grid()), 79);
  eq(e.sheets.MARK_ATTEMPTS.reads.length, 2); eq(e.cache.has(e.key), false);
  eq(e.locks.tryTimeouts, [2000, 2000]); eq(e.locks.release, 0);
});
t('Kunci skrip sibuk oleh kelas lain: semua kelas/unit masih boleh dibaca tanpa mengisi cache', () => {
  const e = world(); e.locks.tryResult = false;
  eq(e.grid().students.length, 12); eq(e.grid(C2).students.length, 1); eq(e.grid(C1, 'C02').items.length, 1);
  eq(Array.from(e.cache.keys()).filter(k => k.startsWith('GRID_')), []);
  eq(e.locks.tryTimeouts, [2000, 2000, 2000]); eq(e.locks.release, 0);
});
t('Fallback bukan jaminan snapshot transaksi: nilai sementara tidak mencemarkan cache selepas rollback simulasi', () => {
  const e = world(); e.locks.tryResult = false; e.locks.held = true;
  e.current()[4] = 70; eq(e.score(e.grid()), 70); eq(e.cache.has(e.key), false);
  e.current()[4] = 60; e.locks.held = false; e.locks.tryResult = true;
  eq(e.score(e.grid()), 60); eq(e.score(e.grid()), 60); eq(e.locks.acquired, e.locks.release);
});
t('Fallback gagal membaca sumber: kekal SERVER_ERROR, tiada cache dan tidak release kunci pihak lain', () => {
  const e = world(); e.locks.tryResult = false; e.locks.held = true; delete e.sheets.MARK_ATTEMPTS;
  eq(e.grid().code, 'SERVER_ERROR'); eq(e.cache.has(e.key), false); eq(e.locks.release, 0); eq(e.locks.held, true);
});

finish();

