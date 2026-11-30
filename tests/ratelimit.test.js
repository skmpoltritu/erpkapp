// Ujian backend: had kadar log masuk gagal (MOCK Google). Jalankan: node tests/ratelimit.test.js
// Untuk ujian mutasi: ERPK_CODE_GS=/laluan/Code.mutan.gs node tests/ratelimit.test.js
const { USERS_HEADER, freshEnv, tok, claimsFor, userRow, post, t, eq, finish } = require('./helpers');

const SUB = { V: '100000000000000000011', I: '100000000000000000012', J: '100000000000000000013', X: '100000000000000000014' };
const MAX = 5, WINDOW = 900;
const STATUS = USERS_HEADER.indexOf('status');

const FLOOD_MAX = 20, FLOOD_WINDOW = 600;

function world(opts) {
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
  for (let i = 0; i < 6; i++) claims[tok('N' + i)] = claimsFor('n' + i + '@gmail.com', '10000000000000000010' + i); // tidak berdaftar, sub berbeza
  const env = freshEnv(rows, claims, opts);
  env.fetches = 0; const realFetch = env.ctx.UrlFetchApp.fetch;
  env.ctx.UrlFetchApp.fetch = u => { env.fetches++; return realFetch(u); };
  env.clock = Math.floor(Date.now() / 1000); env.ctx.nowSec_ = () => env.clock;           // jam terkawal
  env.junk = (n, off = 0) => { for (let i = 0; i < n; i++) env.login('JUNK' + (off + i)); };   // token ditolak Google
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
t('Token tidak sah (aud/iss/exp salah, ditolak Google, terlalu pendek) tidak mencipta kaunter per-identiti; di bawah had global kekal TOKEN_INVALID', () => {
  const e = world();
  for (let i = 0; i < 4; i++) {   // 4 x 4 = 16 token tanpa identiti < FLOOD_MAX; 'pendek' tidak sampai ke Google dan tidak dikira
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

/* ───────────── Had global banjir token (DEC-036, pindaan) ───────────── */

t('Banjir: selepas FLOOD_MAX token tanpa identiti dipercayai, log masuk SAH pun RATE_LIMITED (tanpa UrlFetch)', () => {
  const e = world();
  e.junk(FLOOD_MAX - 1); eq(e.login('J').ok, true, 'sebelum had: masih boleh log masuk');
  const e2 = world(); e2.junk(FLOOD_MAX);
  const before = e2.fetches; const r = e2.login('J');
  eq(r, { ok: false, code: 'RATE_LIMITED' }); eq(e2.fetches, before, 'UrlFetch tidak boleh dipanggil selepas sekatan');
});
t('Banjir: jenis token tanpa identiti (aud/iss/exp salah, ditolak Google) semuanya dikira', () => {
  const e = world();
  const kinds = ['BADAUD', 'EXP', 'BADISS', 'TIADA'];
  for (let i = 0; i < FLOOD_MAX; i++) e.login(kinds[i % kinds.length]);
  eq(e.login('J').code, 'RATE_LIMITED');
});
t('Banjir: token terlalu pendek/panjang (ditolak sebelum UrlFetch) tidak dikira', () => {
  const e = world();
  for (let i = 0; i < FLOOD_MAX + 10; i++) { post(e.ctx, { action: 'login', idToken: 'pendek' }); post(e.ctx, { action: 'login', idToken: 'x'.repeat(5000) }); }
  eq(e.login('J').ok, true); eq(e.cache.has('RLG_TOKEN'), false);
});
t('Banjir: kegagalan pengguna sebenar (NOT_REGISTERED/INACTIVE) TIDAK dikira; 25 penolakan biasa tidak mengunci semua orang', () => {
  const e = world();
  for (let n = 0; n < 5; n++) for (let i = 0; i < MAX; i++) eq(e.login('N' + n).code, 'NOT_REGISTERED');
  for (let i = 0; i < MAX; i++) eq(e.login('I').code, 'INACTIVE');
  eq(e.cache.has('RLG_TOKEN'), false); eq(e.login('J').ok, true);
});
t('Banjir: percubaan oleh identiti yang SUDAH disekat dikira (satu akaun tidak boleh membakar kuota UrlFetch)', () => {
  const e = world();
  for (let i = 0; i < MAX; i++) e.login('N0');
  for (let i = 0; i < FLOOD_MAX - 1; i++) eq(e.login('N0').code, 'RATE_LIMITED');
  eq(e.login('J').ok, true, 'sehingga FLOOD_MAX - 1 percubaan disekat: orang lain masih boleh');
  const e2 = world();
  for (let i = 0; i < MAX; i++) e2.login('N0');
  for (let i = 0; i < FLOOD_MAX; i++) e2.login('N0');
  const f = e2.fetches; eq(e2.login('J').code, 'RATE_LIMITED'); eq(e2.fetches, f);
});
t('Banjir: token tanpa identiti dipercayai tidak membaca USERS (kawalan kos); kawalan positif: log masuk biasa membaca USERS', () => {
  const e = world(); let reads = 0; const orig = e.sheets.USERS.getDataRange;
  e.sheets.USERS.getDataRange = () => { reads++; return orig(); };
  eq(e.login('J').ok, true); eq(reads > 0, true);
  reads = 0; ['BADAUD', 'EXP', 'BADISS', 'TIADA'].forEach(k => eq(e.login(k).code, 'TOKEN_INVALID', k)); eq(reads, 0);
});
t('Banjir: sesi sedia ada tidak terjejas (me berfungsi semasa sekatan global)', () => {
  const e = world(); const s = e.login('J').sessionToken; e.junk(FLOOD_MAX);
  eq(e.login('V').code, 'RATE_LIMITED');
  eq(post(e.ctx, { action: 'me', sessionToken: s }).ok, true);
});
t('Banjir: tingkap tetap, bukan gelongsor; kunci cache ialah "bilangan:saat_mula" dengan TTL = baki tingkap', () => {
  const e = world(); const t0 = e.clock;
  e.junk(1); eq(e.cache.get('RLG_TOKEN'), '1:' + t0); eq(e.cache.ttls.get('RLG_TOKEN'), FLOOD_WINDOW);
  e.clock = t0 + 300; e.junk(1, 1);
  eq(e.cache.get('RLG_TOKEN'), '2:' + t0, 'saat mula tidak berubah'); eq(e.cache.ttls.get('RLG_TOKEN'), FLOOD_WINDOW - 300, 'TTL tidak dilanjutkan');
});
t('Banjir: titisan perlahan (1 token tidak sah setiap 100 saat, 30 kali) tidak pernah mencetuskan sekatan', () => {
  const e = world(); const t0 = e.clock;
  for (let i = 0; i < 30; i++) { e.clock = t0 + i * 100; e.junk(1, i); }
  eq(e.login('J').ok, true);
});
t('Banjir: sekatan tamat tepat apabila tingkap luput (599 s masih disekat, 600 s pulih) dan tingkap baharu bermula dari kosong', () => {
  const e = world(); const t0 = e.clock; e.junk(FLOOD_MAX);
  e.clock = t0 + FLOOD_WINDOW - 1; eq(e.login('J').code, 'RATE_LIMITED');
  e.clock = t0 + FLOOD_WINDOW; eq(e.login('J').ok, true);
  e.cache.delete('RLG_TOKEN'); e.junk(FLOOD_MAX - 1, 100); eq(e.login('V').ok, true, 'kaunter lama tidak dibawa ke tingkap baharu');
});
t('Banjir: audit satu baris LOGIN_FLOOD_BLOCKED (pelaku SYSTEM); percubaan seterusnya tidak menambah baris', () => {
  const e = world(); e.junk(FLOOD_MAX + 15); e.login('J');
  const rows = e.audit().filter(r => r[3] === 'LOGIN_FLOOD_BLOCKED');
  eq(rows.length, 1); eq(rows[0][1], 'SYSTEM'); eq(e.audit().length, 1);
  eq(/idToken|JUNK|\.x{20}/.test(JSON.stringify(rows[0])), false, 'tiada token dalam audit');
});
t('Banjir: ralat menulis audit tidak menghalang sekatan (tetap RATE_LIMITED, bukan SERVER_ERROR)', () => {
  const e = world({ auditThrows: true });
  for (let i = 0; i < FLOOD_MAX; i++) eq(e.login('JUNK' + i), { ok: false, code: 'TOKEN_INVALID' }, 'token ke-' + (i + 1) + ' (termasuk yang mencetuskan sekatan)');
  eq(e.login('J'), { ok: false, code: 'RATE_LIMITED' });
});
t('Banjir: nilai cache rosak atau lama tidak menyekat (selamat-terbuka untuk kaunter, bukan untuk pengesahan)', () => {
  const e = world();
  ['xyz', '', ':', '-5:100', '25:abc', 'NaN:NaN'].forEach(v => { e.cache.set('RLG_TOKEN', v); eq(e.login('J').ok, true, JSON.stringify(v)); });
  e.cache.set('RLG_TOKEN', '25:' + (e.clock - FLOOD_WINDOW - 1)); eq(e.login('J').ok, true, 'luput');
  e.cache.set('RLG_TOKEN', '25:' + (e.clock - 10)); eq(e.login('J').code, 'RATE_LIMITED', 'kawalan positif: nilai sah dalam tingkap menyekat');
});
t('Banjir: nilai rosak dengan saat mula sah dipulihkan sendiri (kaunter tidak terkunci pada NaN/negatif/sifar)', () => {
  ['abc:', '-5:', '0:', '1.5:'].forEach(pre => {
    const e = world(); e.cache.set('RLG_TOKEN', pre + (e.clock - 10));
    e.junk(FLOOD_MAX); eq(e.login('J').code, 'RATE_LIMITED', pre);
  });
});
t('Banjir: tiada kebocoran — jawapan hanya ok+code; kunci global tidak mengandungi token/sub; tidak berlanggar dengan kaunter identiti', () => {
  const e = world(); e.junk(FLOOD_MAX); e.login('I');
  eq(Object.keys(e.login('J')).sort(), ['code', 'ok']);
  eq(/^\d+:\d+$/.test(e.cache.get('RLG_TOKEN')), true); eq(e.rlKeys().length, 0);
});

finish();
