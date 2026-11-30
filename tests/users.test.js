// Ujian backend: urus pengguna + ikatan sesi (MOCK Google). Jalankan: node tests/users.test.js
// Untuk ujian mutasi: ERPK_CODE_GS=/laluan/Code.mutan.gs node tests/users.test.js
const { USERS_HEADER, freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');
const crypto = require('crypto');

const SUB = { A: '100000000000000000001', B: '100000000000000000002', C: '100000000000000000003', D: '100000000000000000004' };

function world(extraRows = []) {
  const rows = [
    userRow({ user_id: 'USR-000001', google_subject_id: SUB.A, email: 'admin@gmail.com', display_name: 'SKM ADMIN', role_code: 'SUPERADMIN' }),
    userRow({ user_id: 'USR-000002', google_subject_id: SUB.B, email: 'cikgu@gmail.com', display_name: 'Cikgu B', role_code: 'TEACHER' }),
    userRow({ user_id: 'USR-000003', google_subject_id: SUB.C, email: 'admin2@gmail.com', display_name: 'Admin C', role_code: 'ADMIN' }),
    userRow({ user_id: 'USR-000004', google_subject_id: SUB.D, email: 'super2@gmail.com', display_name: 'Super D', role_code: 'SUPERADMIN' }),
    ...extraRows
  ];
  const claims = {
    [tok('A')]: claimsFor('admin@gmail.com', SUB.A), [tok('B')]: claimsFor('cikgu@gmail.com', SUB.B),
    [tok('C')]: claimsFor('admin2@gmail.com', SUB.C), [tok('D')]: claimsFor('super2@gmail.com', SUB.D)
  };
  const env = freshEnv(rows, claims);
  const login = k => { const r = post(env.ctx, { action: 'login', idToken: tok(k) }); if (!r.ok) throw new Error('login ' + k + ' gagal ' + r.code); return r.sessionToken; };
  env.S = { A: login('A'), B: login('B'), C: login('C'), D: login('D') };
  env.users = () => env.sheets.USERS.data.slice(1);
  env.audit = () => env.sheets.AUDIT_LOG.data.slice(1).filter(r => !/^LOGIN_|^SUBJECT_/.test(r[3]));
  env.call = (as, action, body = {}) => post(env.ctx, Object.assign({ action, sessionToken: env.S[as] || as }, body));
  env.snapshot = () => JSON.stringify(env.sheets.USERS.data);
  return env;
}
const col = n => USERS_HEADER.indexOf(n);
const rowOf = (env, id) => env.users().find(r => r[0] === id);

/* ───────── Ikatan sesi (pertahanan terhadap penomboran semula / pengubahan baris USERS) ───────── */
t('Sesi baharu membawa subject dan masih sah pada me', () => {
  const e = world(); eq(e.call('A', 'me').ok, true);
  const raw = [...e.cache.values()].map(v => JSON.parse(v)).find(s => s.user_id === 'USR-000001');
  eq(raw.sub, SUB.A);
});
t('user_id ditukar-tukar (penomboran semula) selepas login → sesi lama TIDAK sah (tiada naik taraf senyap)', () => {
  const e = world();
  // Tukar ID antara baris A (SUPERADMIN) dan B (TEACHER)
  e.sheets.USERS.data[1][0] = 'USR-000002'; e.sheets.USERS.data[2][0] = 'USR-000001';
  eq(e.call('A', 'me').code, 'SESSION_INVALID'); eq(e.call('B', 'me').code, 'SESSION_INVALID');
});
t('Sesi lama tanpa subject (format sebelum ikatan) → ditolak (gagal-tutup)', () => {
  const e = world();
  const token = 'f'.repeat(64);
  const key = 'S_' + crypto.createHash('sha256').update(token).digest('hex');
  e.cache.set(key, JSON.stringify({ user_id: 'USR-000001', iat: 1 }));
  eq(e.call(token, 'me').code, 'SESSION_INVALID');
});
t('google_subject_id dikosongkan/ditukar dalam sheet selepas login → sesi tidak sah', () => {
  const e = world(); e.sheets.USERS.data[1][1] = ''; eq(e.call('A', 'me').code, 'SESSION_INVALID');
  const e2 = world(); e2.sheets.USERS.data[1][1] = SUB.B; eq(e2.call('A', 'me').code, 'SESSION_INVALID');
});

/* ───────── Kebenaran: SUPERADMIN sahaja, disemak di server ───────── */
t('Tanpa token / token rawak → SESSION_INVALID untuk ketiga-tiga aksi', () => {
  const e = world();
  ['users.list', 'users.create', 'users.update'].forEach(a => {
    eq(post(e.ctx, { action: a }).code, 'SESSION_INVALID', a);
    eq(post(e.ctx, { action: a, sessionToken: 'z'.repeat(64) }).code, 'SESSION_INVALID', a);
  });
});
t('TEACHER dan ADMIN → FORBIDDEN untuk semua aksi urus pengguna; sheet tidak berubah', () => {
  const e = world(); const snap = e.snapshot();
  ['B', 'C'].forEach(who => {
    eq(e.call(who, 'users.list').code, 'FORBIDDEN', who);
    eq(e.call(who, 'users.create', { email: 'x@gmail.com', displayName: 'X', role: 'SUPERADMIN' }).code, 'FORBIDDEN', who);
    eq(e.call(who, 'users.update', { userId: 'USR-000002', role: 'SUPERADMIN' }).code, 'FORBIDDEN', who);
  });
  eq(e.snapshot(), snap);
});
t('Percubaan akses terhad diaudit ACCESS_DENIED sekali sahaja dalam tempoh hadapan (tiada banjir)', () => {
  const e = world();
  for (let i = 0; i < 6; i++) e.call('B', 'users.list');
  const denied = e.audit().filter(r => r[3] === 'ACCESS_DENIED');
  eq(denied.length, 1); eq(denied[0][1], 'USR-000002'); eq(denied[0][2], 'cikgu@gmail.com');
});
t('SUPERADMIN diturunkan dalam sheet SELEPAS login → serta-merta FORBIDDEN', () => {
  const e = world(); e.sheets.USERS.data[1][col('role_code')] = 'TEACHER';
  eq(e.call('A', 'users.create', { email: 'n@gmail.com', displayName: 'N', role: 'TEACHER' }).code, 'FORBIDDEN');
});
t('SUPERADMIN dinyahaktifkan dalam sheet SELEPAS login → sesi tidak sah', () => {
  const e = world(); e.sheets.USERS.data[1][col('status')] = 'INACTIVE';
  eq(e.call('A', 'users.list').code, 'SESSION_INVALID');
});
t('users.list: tersusun ikut user_id, tidak mendedahkan google_subject_id', () => {
  const e = world(); const r = e.call('A', 'users.list');
  eq(r.ok, true); eq(r.users.map(u => u.userId), ['USR-000001', 'USR-000002', 'USR-000003', 'USR-000004']);
  eq(/100000000000000000|google_subject/.test(JSON.stringify(r)), false);
  eq(r.users[0].signedInBefore, true);
});

/* ───────── Tambah pengguna ───────── */
t('Tambah: ID = nombor tertinggi + 1 (walaupun ada jurang), ACTIVE, subject kosong, pelaku & audit tepat', () => {
  const e = world([userRow({ user_id: 'USR-000009', email: 'lama@gmail.com', status: 'INACTIVE' })]);
  const r = e.call('A', 'users.create', { email: '  Baru@Gmail.COM ', displayName: '  Nur   Aisyah  ', role: 'TEACHER' });
  eq(r.ok, true); eq(r.user.userId, 'USR-000010'); eq(r.user.email, 'baru@gmail.com'); eq(r.user.displayName, 'Nur Aisyah');
  const row = rowOf(e, 'USR-000010');
  eq(row[col('google_subject_id')], ''); eq(row[col('status')], 'ACTIVE'); eq(row[col('role_code')], 'TEACHER');
  eq(row[col('created_by')], 'USR-000001'); eq(row[col('updated_by')], 'USR-000001'); eq(row.length, 10);
  const a = e.audit(); eq(a.length, 1); eq(a[0][3], 'USER_CREATED'); eq(a[0][1], 'USR-000001'); eq(a[0][5], 'USR-000010'); eq(a[0][7], 'TEACHER');
});
t('Tambah: e-mel pendua (tidak peka huruf besar/kecil, termasuk pengguna INACTIVE) → EMAIL_EXISTS', () => {
  const e = world([userRow({ user_id: 'USR-000009', email: 'lama@gmail.com', status: 'INACTIVE' })]); const snap = e.snapshot();
  eq(e.call('A', 'users.create', { email: 'CIKGU@gmail.com', displayName: 'X', role: 'TEACHER' }).code, 'EMAIL_EXISTS');
  eq(e.call('A', 'users.create', { email: 'lama@gmail.com', displayName: 'X', role: 'TEACHER' }).code, 'EMAIL_EXISTS');
  eq(e.snapshot(), snap);
});
t('Tambah: e-mel tidak sah ditolak (kosong, tiada domain, formula, .., ruang, terlalu panjang, bukan string)', () => {
  const e = world(); const snap = e.snapshot();
  const bad = ['', 'abc', 'a@b', '=cmd@x.com', '+1@x.com', '-a@x.com', '@x.com', 'a..b@x.com', 'a b@x.com', 'a@x..com', 'a@x.c',
    'a'.repeat(65) + '@x.com', 'a@' + 'b'.repeat(250) + '.com', 'a@b.com\nx@y.com', 'a@b.com\r\nBcc: x@y.com', 123, null, ['a@b.com'], { a: 1 }];
  bad.forEach(v => {
    const r = e.call('A', 'users.create', { email: v, displayName: 'X', role: 'TEACHER' });
    if (!(r.ok === false && r.code === 'VALIDATION' && r.field === 'email')) throw new Error('diterima: ' + JSON.stringify(v) + ' → ' + JSON.stringify(r));
  });
  eq(e.snapshot(), snap);
});
t('Tambah: nama tidak sah ditolak (kosong, formula, <>, kawalan, >80, bukan string)', () => {
  const e = world(); const snap = e.snapshot();
  const bad = ['', '   ', '=HYPERLINK("http://x")', '+60123', '-cmd', '@SUM(A1)', '<script>x</script>', 'A\u0000B', 'A\tB\u0007', 'x'.repeat(81), 5, null, ['a'], {}];
  bad.forEach(v => {
    const r = e.call('A', 'users.create', { email: 'ok@gmail.com', displayName: v, role: 'TEACHER' });
    if (!(r.ok === false && r.code === 'VALIDATION' && r.field === 'displayName')) throw new Error('diterima: ' + JSON.stringify(v) + ' → ' + JSON.stringify(r));
  });
  eq(e.snapshot(), snap);
  eq(e.call('A', 'users.create', { email: 'ok@gmail.com', displayName: 'x'.repeat(80), role: 'TEACHER' }).ok, true);
});
t('Tambah: peranan tidak sah ditolak (HACKER, huruf kecil, kosong, tiada, bukan string)', () => {
  const e = world(); const snap = e.snapshot();
  ['HACKER', 'teacher', '', undefined, ['TEACHER'], 1].forEach(v => {
    const r = e.call('A', 'users.create', { email: 'ok@gmail.com', displayName: 'X', role: v });
    if (!(r.ok === false && r.code === 'VALIDATION' && r.field === 'role')) throw new Error('diterima: ' + JSON.stringify(v) + ' → ' + JSON.stringify(r));
  });
  eq(e.snapshot(), snap);
});
t('Tambah: medan tambahan (status/subject/user_id/created_by) dalam permintaan DIABAIKAN', () => {
  const e = world();
  const r = e.call('A', 'users.create', { email: 'ok@gmail.com', displayName: 'X', role: 'TEACHER', status: 'INACTIVE',
    google_subject_id: '999', user_id: 'USR-000001', userId: 'USR-000001', created_by: 'HACK' });
  eq(r.ok, true); const row = rowOf(e, r.user.userId);
  eq(row[col('status')], 'ACTIVE'); eq(row[col('google_subject_id')], ''); eq(row[col('created_by')], 'USR-000001'); eq(r.user.userId, 'USR-000005');
});
t('Pengguna baharu boleh log masuk (ikat subject pada log masuk pertama) dengan peranan yang ditetapkan', () => {
  const e = world();
  e.call('A', 'users.create', { email: 'baru@gmail.com', displayName: 'Baru', role: 'ADMIN' });
  const NEW = '100000000000000000099';
  const e2 = e; // token baharu dipetakan melalui UrlFetch mock: tambah ke peta tuntutan
  const login = require('./helpers').tok('NEW');
  // freshEnv menutup peta tuntutan; bina semula persekitaran dengan peta lengkap
  const ctxEnv = freshEnv([...e.users()], { [login]: claimsFor('baru@gmail.com', NEW) });
  const r = post(ctxEnv.ctx, { action: 'login', idToken: login });
  eq(r.ok, true); eq(r.user.role, 'ADMIN'); eq(r.user.displayName, 'Baru');
  eq(ctxEnv.sheets.USERS.data[ctxEnv.sheets.USERS.data.length - 1][col('google_subject_id')], NEW);
});
t('Tambah: gagal tulis audit → baris pengguna digulung balik (tiada perubahan tanpa jejak)', () => {
  const e = world(); const snap = e.snapshot();
  e.sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  eq(e.call('A', 'users.create', { email: 'ok@gmail.com', displayName: 'X', role: 'TEACHER' }).code, 'SERVER_ERROR');
  eq(e.snapshot(), snap);
});
t('Tambah & ubah: kunci skrip diambil dan dilepaskan (tiada lumba ID)', () => {
  const e = world(); const w0 = e.locks.wait, r0 = e.locks.release;
  e.call('A', 'users.create', { email: 'k@gmail.com', displayName: 'K', role: 'TEACHER' });
  e.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN' });
  eq(e.locks.wait - w0, 2); eq(e.locks.release - r0, 2);
});

/* ───────── Ubah pengguna ───────── */
t('Tukar peranan: sheet, updated_by/at, audit (lama→baharu, entiti sasaran), berkuat kuasa serta-merta pada sesi sasaran', () => {
  const e = world();
  const r = e.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN' });
  eq(r.ok, true); eq(r.changed, true); eq(r.user.role, 'ADMIN');
  const row = rowOf(e, 'USR-000002'); eq(row[col('role_code')], 'ADMIN'); eq(row[col('updated_by')], 'USR-000001');
  eq(e.call('B', 'me').user.role, 'ADMIN');
  const a = e.audit(); eq(a.length, 1);
  eq([a[0][1], a[0][3], a[0][5], a[0][6], a[0][7]], ['USR-000001', 'ROLE_CHANGED', 'USR-000002', 'TEACHER', 'ADMIN']);
});
t('Nyahaktif: sesi sedia ada sasaran terus tidak sah; aktifkan semula → log masuk dibenarkan semula', () => {
  const e = world();
  eq(e.call('A', 'users.update', { userId: 'USR-000002', status: 'INACTIVE' }).ok, true);
  eq(e.call('B', 'me').code, 'SESSION_INVALID');
  eq(post(e.ctx, { action: 'login', idToken: tok('B') }).code, 'INACTIVE');
  eq(e.call('A', 'users.update', { userId: 'USR-000002', status: 'ACTIVE' }).ok, true);
  eq(post(e.ctx, { action: 'login', idToken: tok('B') }).ok, true);
  eq(e.audit().map(r => r[3]), ['STATUS_CHANGED', 'STATUS_CHANGED']);
});
t('Ubah diri sendiri: peranan/status → SELF_CHANGE, tiada tulis; nama sendiri dibenarkan', () => {
  const e = world(); const snap = e.snapshot();
  eq(e.call('A', 'users.update', { userId: 'USR-000001', role: 'TEACHER' }).code, 'SELF_CHANGE');
  eq(e.call('A', 'users.update', { userId: 'USR-000001', status: 'INACTIVE' }).code, 'SELF_CHANGE');
  eq(e.snapshot(), snap);
  eq(e.call('A', 'users.update', { userId: 'USR-000001', displayName: 'SKM ADMIN 2' }).ok, true);
  eq(rowOf(e, 'USR-000001')[col('display_name')], 'SKM ADMIN 2');
});
t('Superadmin lain boleh diturunkan selagi masih ada seorang ACTIVE (pelaku)', () => {
  const e = world(); eq(e.call('A', 'users.update', { userId: 'USR-000004', role: 'TEACHER' }).ok, true);
});
t('Invarian: tiada SUPERADMIN ACTIVE yang tinggal → LAST_SUPERADMIN (fungsi tulen, tanpa bergantung pada semakan diri)', () => {
  const e = world();
  const rows = e.sheets.USERS.data.slice(1).map((r, i) => Object.fromEntries(USERS_HEADER.map((h, c) => [h, r[c]])));
  const only = rows.map(u => u.user_id === 'USR-000004' ? u : Object.assign({}, u, { role_code: u.role_code === 'SUPERADMIN' ? 'TEACHER' : u.role_code }));
  const phantom = { user_id: 'USR-000777', status: 'ACTIVE', role_code: 'SUPERADMIN' };
  eq(e.ctx.evaluateUserUpdate_(phantom, only, { userId: 'USR-000004', role: 'TEACHER' }).code, 'LAST_SUPERADMIN');
  eq(e.ctx.evaluateUserUpdate_(phantom, only, { userId: 'USR-000004', status: 'INACTIVE' }).code, 'LAST_SUPERADMIN');
  eq(e.ctx.evaluateUserUpdate_(phantom, only, { userId: 'USR-000004', displayName: 'Nama Baharu' }).ok, true);
});
t('Sasaran tidak wujud / ID tidak sah / ID pendua dalam sheet', () => {
  const e = world(); const snap = e.snapshot();
  eq(e.call('A', 'users.update', { userId: 'USR-000099', role: 'ADMIN' }).code, 'USER_NOT_FOUND');
  ['USR-1', 'usr-000002', '../x', '', 5, null, ['USR-000002'], 'USR-000002; DROP'].forEach(v => {
    const r = e.call('A', 'users.update', { userId: v, role: 'ADMIN' });
    if (!(r.code === 'VALIDATION' && r.field === 'userId')) throw new Error('diterima: ' + JSON.stringify(v) + ' → ' + JSON.stringify(r));
  });
  eq(e.snapshot(), snap);
  const d = world([userRow({ user_id: 'USR-000002', email: 'lain@gmail.com' })]);
  eq(d.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN' }).code, 'DUPLICATE_USER');
});
t('Nilai peranan/status/nama tidak sah ditolak; tiada medan dikenali → VALIDATION changes', () => {
  const e = world(); const snap = e.snapshot();
  const cases = [[{ role: 'ROOT' }, 'role'], [{ role: ['ADMIN'] }, 'role'], [{ status: 'DELETED' }, 'status'], [{ status: 'active' }, 'status'],
    [{ displayName: '=1+1' }, 'displayName'], [{ displayName: '' }, 'displayName'], [{}, 'changes'], [{ email: 'x@y.com' }, 'changes'], [{ google_subject_id: '9' }, 'changes']];
  cases.forEach(([b, f]) => {
    const r = e.call('A', 'users.update', Object.assign({ userId: 'USR-000002' }, b));
    if (!(r.code === 'VALIDATION' && r.field === f)) throw new Error(JSON.stringify(b) + ' → ' + JSON.stringify(r));
  });
  eq(e.snapshot(), snap);
});
t('E-mel dan google_subject_id TIDAK boleh diubah melalui users.update walaupun disertakan bersama medan sah', () => {
  [{ role: 'ADMIN' }, { status: 'INACTIVE' }, { displayName: 'Nama Lain' }, { role: 'ADMIN', status: 'INACTIVE', displayName: 'Nama Lain' }].forEach(b => {
    const e = world();
    eq(e.call('A', 'users.update', Object.assign({ userId: 'USR-000002', email: 'rampas@gmail.com', google_subject_id: '9', user_id: 'USR-000099', created_by: 'HACK' }, b)).ok, true);
    const row = rowOf(e, 'USR-000002'); eq(row[col('email')], 'cikgu@gmail.com', JSON.stringify(b)); eq(row[col('google_subject_id')], SUB.B);
    eq(row[0], 'USR-000002'); eq(row[col('created_by')], 'T');
  });
});
t('Lumba: pelaku diturunkan TEPAT selepas semakan awal tetapi sebelum kunci → ditolak, tiada tulis (create & update)', () => {
  const e = world(); const snap = e.snapshot();
  e.locks.onWait = () => { e.sheets.USERS.data[1][col('role_code')] = 'TEACHER'; };
  const snap2 = () => JSON.stringify(e.sheets.USERS.data);
  eq(e.call('A', 'users.create', { email: 'lumba@gmail.com', displayName: 'L', role: 'TEACHER' }).code, 'FORBIDDEN');
  eq(e.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN' }).code, 'FORBIDDEN');
  eq(e.users().length, 4); eq(rowOf(e, 'USR-000002')[col('role_code')], 'TEACHER');
});
t('Tiada perubahan sebenar (nilai sama) → ok changed:false, tiada audit, updated_at tidak berubah', () => {
  const e = world(); const before = rowOf(e, 'USR-000002')[col('updated_at')];
  const r = e.call('A', 'users.update', { userId: 'USR-000002', role: 'TEACHER', status: 'ACTIVE', displayName: 'Cikgu B' });
  eq(r.ok, true); eq(r.changed, false); eq(e.audit().length, 0); eq(rowOf(e, 'USR-000002')[col('updated_at')], before);
});
t('Beberapa perubahan serentak → satu audit setiap medan, satu updated_by', () => {
  const e = world();
  eq(e.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN', status: 'INACTIVE', displayName: 'Baru B' }).changed, true);
  eq(e.audit().map(r => r[3]).sort(), ['NAME_CHANGED', 'ROLE_CHANGED', 'STATUS_CHANGED']);
});
t('Ubah: gagal tulis audit → semua medan digulung balik', () => {
  const e = world(); const snap = e.snapshot();
  e.sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  eq(e.call('A', 'users.update', { userId: 'USR-000002', role: 'ADMIN', displayName: 'Nama Lain' }).code, 'SERVER_ERROR');
  eq(rowOf(e, 'USR-000002').slice(0, 6).join('|'), JSON.parse(snap)[2].slice(0, 6).join('|'));
});
t('safeCell_: nilai bermula = + - @ dijadikan teks dalam audit', () => {
  const e = world();
  eq(e.ctx.safeCell_('=1+1'), "'=1+1"); eq(e.ctx.safeCell_('+60'), "'+60"); eq(e.ctx.safeCell_('-x'), "'-x"); eq(e.ctx.safeCell_('@a'), "'@a");
  eq(e.ctx.safeCell_('Biasa'), 'Biasa'); eq(e.ctx.safeCell_(null), '');
});
t('Nama lama berformula dalam sheet (kemasukan manual) tidak menjadi formula dalam audit', () => {
  const e = world([userRow({ user_id: 'USR-000005', email: 'f@gmail.com', display_name: '=1+1' })]);
  eq(e.call('A', 'users.update', { userId: 'USR-000005', displayName: 'Betul' }).ok, true);
  eq(e.audit()[0][6], "'=1+1");
});
t('Nombor ID tidak pernah digunakan semula atau dinomborkan semula oleh API (tiada aksi padam)', () => {
  const e = world();
  eq(post(e.ctx, { action: 'users.delete', sessionToken: e.S.A, userId: 'USR-000002' }).code, 'BAD_REQUEST');
  eq(e.users().map(r => r[0]), ['USR-000001', 'USR-000002', 'USR-000003', 'USR-000004']);
});

finish();
