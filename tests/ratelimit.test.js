// Ujian backend: had kadar log masuk gagal (MOCK Google). Jalankan: node tests/ratelimit.test.js
// Untuk ujian mutasi: ERPK_CODE_GS=/laluan/Code.mutan.gs node tests/ratelimit.test.js
const { USERS_HEADER, freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');

const SUB = { V: '100000000000000000011', I: '100000000000000000012', J: '100000000000000000013', X: '100000000000000000014' };
const MAX = 5, WINDOW = 900;
const STATUS = USERS_HEADER.indexOf('status');

function world() {
  const rows = [
    userRow({ user_id: 'USR-000001', google_subject_id: SUB.V, email: 'mangsa@gmail.com', display_name: 'Mangsa' }),
    userRow({ user_id: 'USR-000002', google_subject_id: SUB.I, email: 'ina@gmail.com', display_name: 'Ina', status: 'INACTIVE' }),
    userRow({ user_id: 'USR-000003', google_subject_id: SUB.J, email: 'jaja@gmail.com', display_name: 'Jaja' })
  ];
  const claims = {
    [tok('V')]: claimsFor('mangsa@gmail.com', SUB.V),
    [tok('I')]: claimsFor('ina@gmail.com', SUB.I),
    [tok('J')]: claimsFor('jaja@gmail.com', SUB.J),
    [tok('X')]: claimsFor('asing@gmail.com', SUB.X),                     // tidak berdaftar
    [tok('ATK')]: claimsFor('mangsa@gmail.com', SUB.X),                  // e-mel mangsa, subject penyerang
    [tok('BADAUD')]: claimsFor('ina@gmail.com', SUB.I, { aud: 'lain' }),
    [tok('EXP')]: claimsFor('ina@gmail.com', SUB.I, { exp: '1' }),
    [tok('BADISS')]: claimsFor('ina@gmail.com', SUB.I, { iss: 'https://evil.example' })
  };
  const env = freshEnv(rows, claims);
  env.login = k => post(env.ctx, { action: 'login', idToken: tok(k) });
  env.audit = () => env.sheets.AUDIT_LOG.data.slice(1);
  env.rlKeys = () => [...env.cache.keys()].filter(k => k.startsWith('RL_'));
  return env;
}

t('Akaun INACTIVE: MAX kegagalan pertama dijawab seperti biasa, selepas itu RATE_LIMITED', () => {
  const e = world();
  for (let i = 0; i < MAX; i++) eq(e.login('I').code, 'INACTIVE', 'percubaan ' + (i + 1));
  eq(e.login('I').code, 'RATE_LIMITED'); eq(e.login('I').code, 'RATE_LIMITED');
});
t('Jawapan RATE_LIMITED tidak mendedahkan apa-apa selain ok dan code', () => {
  const e = world(); for (let i = 0; i < MAX; i++) e.login('I');
  eq(Object.keys(e.login('I')).sort(), ['code', 'ok']);
});
t('Audit terhad: MAX x LOGIN_DENIED + 1 x LOGIN_RATE_LIMITED; percubaan disekat tidak menambah baris', () => {
  const e = world();
  for (let i = 0; i < MAX + 4; i++) e.login('I');
  const acts = e.audit().map(r => r[3]);
  eq(acts.filter(a => a === 'LOGIN_DENIED').length, MAX); eq(acts.filter(a => a === 'LOGIN_RATE_LIMITED').length, 1); eq(acts.length, MAX + 1);
});
t('Percubaan disekat tidak membaca USERS (kawalan kos); kawalan positif: log masuk biasa membaca USERS', () => {
  const e = world(); let reads = 0; const orig = e.sheets.USERS.getDataRange;
  e.sheets.USERS.getDataRange = () => { reads++; return orig(); };
  eq(e.login('J').ok, true); eq(reads > 0, true);
  for (let i = 0; i < MAX; i++) e.login('I');
  reads = 0; eq(e.login('I').code, 'RATE_LIMITED'); eq(reads, 0);
});
t('Kunci cache ialah SHA-256(sub) dengan TTL tingkap; sub mentah tidak disimpan dalam kunci', () => {
  const e = world(); e.login('I');
  const keys = e.rlKeys(); eq(keys.length, 1);
  eq(/^RL_[0-9a-f]{64}$/.test(keys[0]), true); eq(keys[0].includes(SUB.I), false);
  eq(e.cache.ttls.get(keys[0]), WINDOW);
});
t('Penyerang tidak boleh menyekat mangsa: kaunter diikat pada sub token sendiri, bukan e-mel', () => {
  const e = world();
  for (let i = 0; i < MAX + 2; i++) e.login('ATK');
  eq(e.login('ATK').code, 'RATE_LIMITED');
  eq(e.login('V').ok, true);
});
t('Kegagalan satu identiti tidak menyekat identiti lain', () => {
  const e = world();
  for (let i = 0; i < MAX + 1; i++) e.login('I');
  eq(e.login('J').ok, true);
});
t('Token tidak sah (aud/iss/exp salah, ditolak Google, terlalu pendek) tidak mencipta kaunter dan tidak pernah RATE_LIMITED', () => {
  const e = world();
  for (let i = 0; i < MAX + 3; i++) {
    ['BADAUD', 'EXP', 'BADISS', 'TIADA'].forEach(k => e.login(k));
    post(e.ctx, { action: 'login', idToken: 'pendek' });
  }
  eq(e.rlKeys().length, 0);
  ['BADAUD', 'EXP', 'BADISS', 'TIADA'].forEach(k => eq(e.login(k).code, 'TOKEN_INVALID', k));
});
t('Log masuk berjaya mengosongkan kaunter (kegagalan lama tidak dibawa ke hadapan)', () => {
  const e = world();
  for (let i = 0; i < MAX - 1; i++) eq(e.login('I').code, 'INACTIVE');
  e.sheets.USERS.data[2][STATUS] = 'ACTIVE';
  eq(e.login('I').ok, true); eq(e.rlKeys().length, 0);
  e.sheets.USERS.data[2][STATUS] = 'INACTIVE';
  for (let i = 0; i < MAX; i++) eq(e.login('I').code, 'INACTIVE');
  eq(e.login('I').code, 'RATE_LIMITED');
});
t('Identiti tidak berdaftar: disekat selepas MAX tetapi TIDAK menulis audit (tiada banjir)', () => {
  const e = world();
  for (let i = 0; i < MAX; i++) eq(e.login('X').code, 'NOT_REGISTERED');
  eq(e.login('X').code, 'RATE_LIMITED'); eq(e.audit().length, 0);
});
t('Sekatan masih berkuat walaupun akaun diaktifkan semula; ditarik balik hanya apabila tingkap luput', () => {
  const e = world();
  for (let i = 0; i < MAX; i++) e.login('I');
  e.sheets.USERS.data[2][STATUS] = 'ACTIVE';
  eq(e.login('I').code, 'RATE_LIMITED');
  e.rlKeys().forEach(k => e.cache.delete(k)); // meniru kunci cache luput selepas 15 minit
  eq(e.login('I').ok, true);
});

finish();
