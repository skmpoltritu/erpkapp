// Ujian logik backend dengan MOCK (bukan Google sebenar). Jalankan: node tests/login.test.js
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');

const CLIENT_ID = '773877410297-mfqnsqf4kbbqabiqlnqgjri3gbqienps.apps.googleusercontent.com';
const NOW = Math.floor(Date.now() / 1000);

/* ── Sheet palsu yang meniru kelakuan Sheets: nombor-seperti-teks jadi Number kecuali format '@' ── */
function makeSheet(rows) {
  const data = rows.map(r => r.slice());
  const textCells = new Set();
  const key = (r, c) => r + ',' + c;
  const rangeOf = (r, c, nr = 1, nc = 1) => ({
    getValue: () => (data[r - 1] || [])[c - 1] ?? '',
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] || [])[c - 1 + j] ?? '')),
    setNumberFormat(f) { if (f === '@') textCells.add(key(r, c)); return this; },
    setValue(v) {
      while (data.length < r) data.push([]);
      let out = v;
      if (typeof v === 'string' && /^\d+$/.test(v) && !textCells.has(key(r, c))) out = Number(v); // lossy!
      data[r - 1][c - 1] = out; return this;
    }
  });
  return { data, getDataRange: () => ({ getValues: () => data.map(r => r.slice()) }), getRange: rangeOf, appendRow: r => data.push(r) };
}

const USERS_HEADER = ['user_id','google_subject_id','email','display_name','role_code','status','created_by','created_at','updated_by','updated_at'];
const AUDIT_HEADER = ['audit_id','actor_user_id','actor_email','action','entity_type','entity_id','old_value','new_value','reason','request_id','created_at'];
const SUB_A = '100000000000000000001', SUB_B = '100000000000000000002';

function freshEnv(userRows, claimsByToken) {
  const sheets = { USERS: makeSheet([USERS_HEADER, ...userRows]), AUDIT_LOG: makeSheet([AUDIT_HEADER]) };
  const cache = new Map();
  const ctx = {
    console,
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_a, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (_d, _tz, fmt) => (fmt.includes('XXX') ? new Date().toISOString().slice(0, 19) + '+08:00' : '20261130000000')
    },
    CacheService: { getScriptCache: () => ({ put: (k, v) => cache.set(k, v), get: k => cache.get(k) ?? null, remove: k => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'TEST_ID' }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: n => sheets[n] || null }) },
    UrlFetchApp: { fetch: url => {
      const tok = decodeURIComponent(url.split('id_token=')[1]);
      const c = claimsByToken[tok];
      return { getResponseCode: () => (c ? 200 : 400), getContentText: () => JSON.stringify(c || { error: 'invalid_token' }) };
    } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType() { return { getContent: () => s }; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8'), ctx);
  return { ctx, sheets, cache };
}

const tok = n => (n + '.').padEnd(150, 'x');
const goodClaims = (o = {}) => Object.assign({ aud: CLIENT_ID, iss: 'https://accounts.google.com', sub: SUB_A, email: 'cikgu@gmail.com',
  email_verified: 'true', exp: String(NOW + 3600), name: 'Cikgu A' }, o);
const userRow = (o = {}) => { const u = Object.assign({ user_id: 'USR-000010', google_subject_id: '', email: 'cikgu@gmail.com', display_name: 'Cikgu A',
  role_code: 'TEACHER', status: 'ACTIVE', created_by: 'T', created_at: 'x', updated_by: 'T', updated_at: 'x' }, o); return USERS_HEADER.map(h => u[h]); };
const post = (ctx, body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

const results = [];
function t(name, fn) { try { fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name + '  → ' + e.message]); } }
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' dapat ' + JSON.stringify(a) + ' jangka ' + JSON.stringify(b)); };

/* ── evaluateLogin_ (fungsi tulen) ── */
const { ctx: P } = freshEnv([], {});
const U = (o) => Object.fromEntries(USERS_HEADER.map((h, i) => [h, userRow(o)[i]]));
const ev = (claims, users) => P.evaluateLogin_(claims, users, NOW, CLIENT_ID);

t('Gmail berdaftar + subject kosong → OK, perlu ikat', () => { const r = ev(goodClaims(), [U()]); eq(r.ok, true); eq(r.needsBind, true); });
t('Domain bukan dvs.gov.my dibenarkan (keputusan Owner)', () => eq(ev(goodClaims({ email: 'x@yahoo.com' }), [U({ email: 'x@yahoo.com' })]).ok, true));
t('Subject sepadan → OK, tiada ikat', () => { const r = ev(goodClaims(), [U({ google_subject_id: SUB_A })]); eq(r.ok, true); eq(r.needsBind, false); });
t('Emel huruf besar/kecil tidak dipeduli', () => eq(ev(goodClaims({ email: 'CIKGU@Gmail.com' }), [U()]).ok, true));
t('Padanan ikut subject walaupun emel berubah', () => eq(ev(goodClaims({ email: 'baru@gmail.com' }), [U({ google_subject_id: SUB_A })]).ok, true));
t('Tidak berdaftar → NOT_REGISTERED', () => eq(ev(goodClaims({ email: 'asing@gmail.com', sub: SUB_B }), [U()]).code, 'NOT_REGISTERED'));
t('INACTIVE → ditolak', () => eq(ev(goodClaims(), [U({ status: 'INACTIVE' })]).code, 'INACTIVE'));
t('Status huruf kecil "active" → ditolak (ketat)', () => eq(ev(goodClaims(), [U({ status: 'active' })]).code, 'INACTIVE'));
t('Emel sama, subject lain → SUBJECT_MISMATCH', () => eq(ev(goodClaims({ sub: SUB_B }), [U({ google_subject_id: SUB_A })]).code, 'SUBJECT_MISMATCH'));
t('Dua baris emel sama → DUPLICATE_USER', () => eq(ev(goodClaims(), [U(), U({ user_id: 'USR-000011' })]).code, 'DUPLICATE_USER'));
t('Role tidak sah → ROLE_INVALID', () => eq(ev(goodClaims(), [U({ role_code: 'HACKER' })]).code, 'ROLE_INVALID'));
t('aud salah → TOKEN_INVALID', () => eq(ev(goodClaims({ aud: 'lain.apps.googleusercontent.com' }), [U()]).code, 'TOKEN_INVALID'));
t('iss salah → TOKEN_INVALID', () => eq(ev(goodClaims({ iss: 'https://evil.example' }), [U()]).code, 'TOKEN_INVALID'));
t('Token tamat → TOKEN_INVALID', () => eq(ev(goodClaims({ exp: String(NOW - 5) }), [U()]).code, 'TOKEN_INVALID'));
t('exp bukan nombor → TOKEN_INVALID', () => eq(ev(goodClaims({ exp: 'abc' }), [U()]).code, 'TOKEN_INVALID'));
t('email_verified false → EMAIL_NOT_VERIFIED', () => eq(ev(goodClaims({ email_verified: 'false' }), [U()]).code, 'EMAIL_NOT_VERIFIED'));
t('sub hilang → TOKEN_INVALID', () => eq(ev(goodClaims({ sub: '' }), [U()]).code, 'TOKEN_INVALID'));
t('claims null → TOKEN_INVALID', () => eq(ev(null, [U()]).code, 'TOKEN_INVALID'));
t('ALLOWED_DOMAIN dalam CONFIG tidak digunakan oleh kod', () => eq(/ALLOWED_DOMAIN/.test(fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8').replace(/^\s*\*.*$/gm, '')), false));

/* ── Aliran penuh dengan mock ── */
t('Aliran penuh: login → ikat subject (teks, tepat) → me → logout → me ditolak', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  const r = post(ctx, { action: 'login', idToken: tok('ok') });
  eq(r.ok, true); eq(r.user.role, 'TEACHER'); eq(r.sessionToken.length, 64);
  eq(sheets.USERS.data[1][1], SUB_A, 'subject tersimpan tepat (bukan Number)');
  eq(sheets.USERS.data[1][8], 'SYSTEM_LOGIN_BIND', 'updated_by');
  eq(post(ctx, { action: 'me', sessionToken: r.sessionToken }).ok, true);
  post(ctx, { action: 'logout', sessionToken: r.sessionToken });
  eq(post(ctx, { action: 'me', sessionToken: r.sessionToken }).code, 'SESSION_INVALID');
});
t('Audit: SUBJECT_BOUND + LOGIN_SUCCESS ditulis dengan lajur betul', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  post(ctx, { action: 'login', idToken: tok('ok') });
  const rows = sheets.AUDIT_LOG.data.slice(1);
  eq(rows.map(r => r[3]), ['SUBJECT_BOUND', 'LOGIN_SUCCESS']); eq(rows[0][2], 'cikgu@gmail.com'); eq(rows[0].length, 11);
});
t('Log masuk kali kedua: tiada ikat semula', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  post(ctx, { action: 'login', idToken: tok('ok') }); post(ctx, { action: 'login', idToken: tok('ok') });
  eq(sheets.AUDIT_LOG.data.slice(1).filter(r => r[3] === 'SUBJECT_BOUND').length, 1);
});
t('Pengguna dinyahaktifkan SELEPAS login → sesi terus tidak sah', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  const r = post(ctx, { action: 'login', idToken: tok('ok') });
  sheets.USERS.data[1][5] = 'INACTIVE';
  eq(post(ctx, { action: 'me', sessionToken: r.sessionToken }).code, 'SESSION_INVALID');
});
t('Token palsu (Google tolak) → TOKEN_INVALID, tiada tulis audit', () => {
  const { ctx, sheets } = freshEnv([userRow()], {});
  eq(post(ctx, { action: 'login', idToken: tok('palsu') }).code, 'TOKEN_INVALID'); eq(sheets.AUDIT_LOG.data.length, 1);
});
t('Tidak berdaftar → NOT_REGISTERED, TIADA baris audit (elak banjir)', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('x')]: goodClaims({ email: 'asing@gmail.com', sub: SUB_B }) });
  eq(post(ctx, { action: 'login', idToken: tok('x') }).code, 'NOT_REGISTERED'); eq(sheets.AUDIT_LOG.data.length, 1);
});
t('INACTIVE → ditolak dan diaudit LOGIN_DENIED', () => {
  const { ctx, sheets } = freshEnv([userRow({ status: 'INACTIVE' })], { [tok('i')]: goodClaims() });
  eq(post(ctx, { action: 'login', idToken: tok('i') }).code, 'INACTIVE'); eq(sheets.AUDIT_LOG.data[1][3], 'LOGIN_DENIED');
});
t('Token terlalu pendek / bukan string ditolak sebelum panggil Google', () => {
  const { ctx } = freshEnv([userRow()], {});
  eq(post(ctx, { action: 'login', idToken: 'abc' }).code, 'TOKEN_INVALID'); eq(post(ctx, { action: 'login', idToken: 123 }).code, 'TOKEN_INVALID');
});
t('Sesi: token rawak 64 aksara, cache simpan hash (bukan token mentah)', () => {
  const { ctx, cache } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  const r = post(ctx, { action: 'login', idToken: tok('ok') });
  eq([...cache.keys()].some(k => k.includes(r.sessionToken)), false); eq([...cache.keys()][0].startsWith('S_'), true);
});
t('Header USERS tidak sepadan → gagal tertutup SERVER_ERROR', () => {
  const { ctx, sheets } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  sheets.USERS.data[0][2] = 'emel_salah';
  eq(post(ctx, { action: 'login', idToken: tok('ok') }).code, 'SERVER_ERROR');
});
t('Aksi tidak dikenali / JSON rosak → ralat selamat', () => {
  const { ctx } = freshEnv([userRow()], {});
  eq(post(ctx, { action: 'padam' }).code, 'BAD_REQUEST');
  eq(JSON.parse(ctx.doPost({ postData: { contents: '{rosak' } }).getContent()).code, 'SERVER_ERROR');
});
t('Respons tidak mendedahkan user_id / subject / token Google', () => {
  const { ctx } = freshEnv([userRow()], { [tok('ok')]: goodClaims() });
  const s = JSON.stringify(post(ctx, { action: 'login', idToken: tok('ok') }));
  eq(/USR-|10000000|idToken/.test(s), false);
});

const f = results.filter(r => r[0] === 'FAIL');
results.forEach(r => console.log(r[0] + '  ' + r[1]));
console.log(`\n${results.length - f.length} PASS, ${f.length} FAIL`);
process.exit(f.length ? 1 : 0);
