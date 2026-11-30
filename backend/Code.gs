/**
 * eRPK — Backend log masuk (Google Apps Script)
 *
 * Skop versi ini: SAHKAN Google ID token -> semak USERS (mesti ACTIVE) -> keluarkan sesi,
 * serta urus pengguna (users.list / users.create / users.update) untuk SUPERADMIN sahaja.
 * Tiada kata laluan disimpan. Tiada pengiraan markah di sini.
 * user_id TIDAK PERNAH dinomborkan semula atau digunakan semula; sesi diikat pada google_subject_id.
 * Log masuk gagal berulang bagi identiti Google yang sama dihadkan (LOGIN_FAIL_MAX dalam LOGIN_FAIL_WINDOW_SEC).
 * Banjir token (tanpa identiti dipercayai) dihadkan secara global (TOKEN_FLOOD_MAX dalam TOKEN_FLOOD_WINDOW_SEC); sesi sedia ada tidak terjejas.
 * Keputusan Owner: akaun @gmail dibenarkan. Pintu sebenar = rekod ACTIVE dalam USERS.
 * CONFIG.ALLOWED_DOMAIN sengaja TIDAK digunakan.
 *
 * Tetapan sekali sahaja (Project Settings > Script properties):
 *   SPREADSHEET_ID = ID fail eRPK_DATA
 * Deploy sebagai Web app: Execute as = Me (pemilik eRPK_DATA), Who has access = Anyone.
 */

var ERPK = {
  CLIENT_ID: '773877410297-mfqnsqf4kbbqabiqlnqgjri3gbqienps.apps.googleusercontent.com',
  SESSION_TTL_SEC: 6 * 60 * 60, // had maksimum CacheService = 6 jam
  TZ: 'Asia/Kuala_Lumpur',
  ROLES: ['TEACHER', 'ADMIN', 'SUPERADMIN'],
  STATUSES: ['ACTIVE', 'INACTIVE'],
  NAME_MAX: 80,
  DENIED_AUDIT_THROTTLE_SEC: 600, // satu baris ACCESS_DENIED seorang pengguna setiap 10 minit (elak banjir AUDIT_LOG)
  LOGIN_FAIL_MAX: 5,              // kegagalan log masuk bagi satu identiti Google sebelum disekat
  LOGIN_FAIL_WINDOW_SEC: 900,     // tingkap kegagalan = tempoh sekatan: 15 minit selepas kegagalan terakhir
  TOKEN_FLOOD_MAX: 20,            // token tanpa identiti dipercayai (+ percubaan identiti yang sudah disekat) sebelum SEMUA log masuk baharu disekat
  TOKEN_FLOOD_WINDOW_SEC: 600,    // tingkap tetap 10 minit dari kegagalan pertama; sekatan global tamat bersama tingkap
  FLOOD_KEY: 'RLG_TOKEN',         // satu kunci global (bukan RL_<hash>, supaya tidak berlanggar dengan kaunter identiti)
  ISSUERS: ['accounts.google.com', 'https://accounts.google.com'],
  USERS_HEADER: ['user_id', 'google_subject_id', 'email', 'display_name', 'role_code',
                 'status', 'created_by', 'created_at', 'updated_by', 'updated_at'],
  AUDIT_HEADER: ['audit_id', 'actor_user_id', 'actor_email', 'action', 'entity_type',
                 'entity_id', 'old_value', 'new_value', 'reason', 'request_id', 'created_at']
};

/* ───────────── Titik masuk ───────────── */

function doGet() {
  return json_({ ok: true });
}

function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (req.action) {
      case 'login':  out = handleLogin_(req);  break;
      case 'me':     out = handleMe_(req);     break;
      case 'logout': out = handleLogout_(req); break;
      case 'users.list':   out = handleUsersList_(req);   break;
      case 'users.create': out = handleUsersCreate_(req); break;
      case 'users.update': out = handleUsersUpdate_(req); break;
      default:       out = fail_('BAD_REQUEST');
    }
  } catch (err) {
    console.error('doPost: ' + (err && err.message)); // jangan sekali-kali log token
    out = fail_('SERVER_ERROR');
  }
  return json_(out);
}

/* ───────────── Pengendali ───────────── */

function handleLogin_(req) {
  var idToken = req.idToken;
  if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 4096) {
    return fail_('TOKEN_INVALID');
  }
  // Had global banjir token: semak SEBELUM UrlFetch supaya kuota UrlFetch harian dilindungi. Sesi sedia ada tidak terjejas.
  if (floodCount_(nowSec_()) >= ERPK.TOKEN_FLOOD_MAX) return fail_('RATE_LIMITED');
  var claims = fetchTokenClaims_(idToken);
  var rl = loginLimitKey_(claims, nowSec_(), ERPK.CLIENT_ID);
  if (!rl) { floodFailed_(nowSec_()); return fail_('TOKEN_INVALID'); } // tiada identiti dipercayai: tidak baca USERS, tidak diaudit
  if (loginFailCount_(rl) >= ERPK.LOGIN_FAIL_MAX) { floodFailed_(nowSec_()); return fail_('RATE_LIMITED'); } // sebelum baca USERS / tulis audit
  var table = usersTable_();
  var d = evaluateLogin_(claims, table.rows, nowSec_(), ERPK.CLIENT_ID);

  if (!d.ok) {
    var fails = rl ? loginFailed_(rl) : 0;
    // Hanya rekod audit untuk pengguna yang DIKENALI. NOT_REGISTERED/TOKEN_INVALID tidak
    // diaudit supaya sesiapa dengan akaun Google tidak boleh membanjiri AUDIT_LOG.
    if (d.user) audit_(d.user, 'LOGIN_DENIED', '', d.code);
    // Satu baris sahaja apabila had dicapai; percubaan seterusnya disekat sebelum sampai ke audit.
    if (d.user && fails === ERPK.LOGIN_FAIL_MAX) {
      audit_(d.user, 'LOGIN_RATE_LIMITED', '', 'Disekat ' + ERPK.LOGIN_FAIL_WINDOW_SEC + ' saat selepas ' + fails + ' percubaan gagal');
    }
    return fail_(d.code);
  }

  if (d.needsBind) {
    bindSubject_(d.user, String(claims.sub));
    audit_(d.user, 'SUBJECT_BOUND', '', 'Pengikatan google_subject_id pada log masuk pertama');
  }
  if (rl) loginClear_(rl);
  var token = createSession_(d.user);
  audit_(d.user, 'LOGIN_SUCCESS', '', '');
  return {
    ok: true,
    sessionToken: token,
    expiresInSec: ERPK.SESSION_TTL_SEC,
    user: publicUser_(d.user)
  };
}

function handleMe_(req) {
  var user = getSession_(req.sessionToken);
  return user ? { ok: true, user: publicUser_(user) } : fail_('SESSION_INVALID');
}

function handleLogout_(req) {
  if (typeof req.sessionToken === 'string' && req.sessionToken.length === 64) {
    CacheService.getScriptCache().remove(sessKey_(req.sessionToken));
  }
  return { ok: true };
}

/* ───────────── Urus pengguna (SUPERADMIN sahaja; semakan di SERVER, bukan di pelayar) ───────────── */

function requireSuperadmin_(req) {
  var user = getSession_(req.sessionToken);
  if (!user) return { ok: false, res: fail_('SESSION_INVALID') };
  if (str_(user.role_code) !== 'SUPERADMIN') {
    auditDenied_(user, req.action);
    return { ok: false, res: fail_('FORBIDDEN') };
  }
  return { ok: true, actor: user };
}

function handleUsersList_(req) {
  var a = requireSuperadmin_(req);
  if (!a.ok) return a.res;
  var rows = usersTable_().rows.slice().sort(function (x, y) { return str_(x.user_id) < str_(y.user_id) ? -1 : 1; });
  return { ok: true, users: rows.map(adminUser_) };
}

function handleUsersCreate_(req) {
  var a = requireSuperadmin_(req);
  if (!a.ok) return a.res;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var t = usersTable_();                                   // baca semula DALAM kunci
    var actor = activeSuperadmin_(t.rows, a.actor.user_id);  // peranan mungkin berubah sejak semakan awal
    if (!actor) return fail_('FORBIDDEN');
    var d = evaluateNewUser_(req, t.rows);
    if (!d.ok) return fail_(d.code, d.field);
    var userId = nextUserId_(t.rows);
    var now = isoNow_();
    t.sheet.appendRow([userId, '', d.email, d.displayName, d.role, 'ACTIVE', str_(actor.user_id), now, str_(actor.user_id), now]);
    try {
      auditChange_(actor, 'USER_CREATED', userId, '', d.role, 'Pengguna ditambah oleh SUPERADMIN: ' + d.email);
    } catch (err) {
      var again = usersTable_().rows.filter(function (u) { return str_(u.user_id) === userId; })[0];
      if (again) t.sheet.deleteRow(again._row);              // gulung balik: tiada perubahan tanpa jejak audit
      throw err;
    }
    var created = usersTable_().rows.filter(function (u) { return str_(u.user_id) === userId; })[0];
    return { ok: true, user: adminUser_(created) };
  } finally {
    lock.releaseLock();
  }
}

function handleUsersUpdate_(req) {
  var a = requireSuperadmin_(req);
  if (!a.ok) return a.res;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var t = usersTable_();
    var actor = activeSuperadmin_(t.rows, a.actor.user_id);
    if (!actor) return fail_('FORBIDDEN');
    var d = evaluateUserUpdate_(actor, t.rows, req);
    if (!d.ok) return fail_(d.code, d.field);
    if (d.changes.length === 0) return { ok: true, changed: false, user: adminUser_(d.target) };

    var col = function (name) { return t.header.indexOf(name) + 1; };
    var applied = [];
    try {
      d.changes.forEach(function (c) {
        var cell = t.sheet.getRange(d.target._row, col(c.column));
        if (c.column === 'display_name') cell.setNumberFormat('@');
        cell.setValue(c.newValue);
        applied.push(c);
      });
      t.sheet.getRange(d.target._row, col('updated_by')).setValue(str_(actor.user_id));
      t.sheet.getRange(d.target._row, col('updated_at')).setValue(isoNow_());
      d.changes.forEach(function (c) {
        auditChange_(actor, c.action, str_(d.target.user_id), c.oldValue, c.newValue, c.reason);
      });
    } catch (err) {
      applied.forEach(function (c) { t.sheet.getRange(d.target._row, col(c.column)).setValue(c.oldValue); });
      throw err;                                             // gulung balik: tiada perubahan tanpa jejak audit
    }
    var fresh = usersTable_().rows.filter(function (u) { return str_(u.user_id) === str_(d.target.user_id); })[0];
    return { ok: true, changed: true, user: adminUser_(fresh) };
  } finally {
    lock.releaseLock();
  }
}

/* ───────────── Logik keputusan (fungsi tulen, diuji di luar GAS) ───────────── */

var EMAIL_RE = /^[a-z0-9][a-z0-9._%+\-]{0,63}@[a-z0-9](?:[a-z0-9.\-]{0,251}[a-z0-9])?\.[a-z]{2,24}$/;

function cleanName_(v) {
  if (typeof v !== 'string') return null;
  var s = v.replace(/\s+/g, ' ').trim();
  if (!s || s.length > ERPK.NAME_MAX) return null;
  if (/[\u0000-\u001F\u007F<>]/.test(s)) return null;
  if (/^[=+\-@]/.test(s)) return null;                       // elak suntikan formula Sheets
  return s;
}

/** @return {{ok:boolean, code?:string, field?:string, email?:string, displayName?:string, role?:string}} */
function evaluateNewUser_(input, users) {
  input = input || {};
  var email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_RE.test(email) || /\.\./.test(email)) return { ok: false, code: 'VALIDATION', field: 'email' };
  var name = cleanName_(input.displayName);
  if (name === null) return { ok: false, code: 'VALIDATION', field: 'displayName' };
  if (typeof input.role !== 'string' || ERPK.ROLES.indexOf(input.role) < 0) return { ok: false, code: 'VALIDATION', field: 'role' };
  var dup = users.some(function (u) { return str_(u.email).toLowerCase() === email; });
  if (dup) return { ok: false, code: 'EMAIL_EXISTS' };
  return { ok: true, email: email, displayName: name, role: input.role };
}

/** user_id baharu = nombor tertinggi + 1. Tidak pernah menomborkan semula atau menggunakan semula ID. */
function nextUserId_(users) {
  var max = 0;
  users.forEach(function (u) {
    var m = /^USR-(\d+)$/.exec(str_(u.user_id));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return 'USR-' + ('000000' + (max + 1)).slice(-6);
}

function activeSuperadmin_(users, userId) {
  var u = users.filter(function (r) { return str_(r.user_id) === str_(userId); })[0];
  return u && str_(u.status) === 'ACTIVE' && str_(u.role_code) === 'SUPERADMIN' ? u : null;
}

/**
 * @param {Object} actor  Baris USERS milik SUPERADMIN yang memanggil
 * @param {Array<Object>} users
 * @param {Object} input  {userId, role?, status?, displayName?}
 * @return {{ok:boolean, code?:string, field?:string, target?:Object, changes?:Array<Object>}}
 */
function evaluateUserUpdate_(actor, users, input) {
  input = input || {};
  var userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (!/^USR-\d{6,}$/.test(userId)) return { ok: false, code: 'VALIDATION', field: 'userId' };
  var matches = users.filter(function (u) { return str_(u.user_id) === userId; });
  if (matches.length === 0) return { ok: false, code: 'USER_NOT_FOUND' };
  if (matches.length > 1) return { ok: false, code: 'DUPLICATE_USER' };
  var target = matches[0];
  var self = str_(target.user_id) === str_(actor.user_id);
  var has = function (k) { return Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined; };
  var changes = [];

  if (!has('role') && !has('status') && !has('displayName')) return { ok: false, code: 'VALIDATION', field: 'changes' };

  if (has('role')) {
    if (typeof input.role !== 'string' || ERPK.ROLES.indexOf(input.role) < 0) return { ok: false, code: 'VALIDATION', field: 'role' };
    if (input.role !== str_(target.role_code)) {
      if (self) return { ok: false, code: 'SELF_CHANGE' };
      changes.push({ column: 'role_code', action: 'ROLE_CHANGED', oldValue: str_(target.role_code), newValue: input.role,
        reason: 'Peranan ditukar oleh SUPERADMIN melalui skrin Urus Pengguna' });
    }
  }
  if (has('status')) {
    if (typeof input.status !== 'string' || ERPK.STATUSES.indexOf(input.status) < 0) return { ok: false, code: 'VALIDATION', field: 'status' };
    if (input.status !== str_(target.status)) {
      if (self) return { ok: false, code: 'SELF_CHANGE' };
      changes.push({ column: 'status', action: 'STATUS_CHANGED', oldValue: str_(target.status), newValue: input.status,
        reason: 'Status ditukar oleh SUPERADMIN melalui skrin Urus Pengguna' });
    }
  }
  if (has('displayName')) {
    var name = cleanName_(input.displayName);
    if (name === null) return { ok: false, code: 'VALIDATION', field: 'displayName' };
    if (name !== str_(target.display_name)) {
      changes.push({ column: 'display_name', action: 'NAME_CHANGED', oldValue: str_(target.display_name), newValue: name,
        reason: 'Nama paparan ditukar oleh SUPERADMIN melalui skrin Urus Pengguna' });
    }
  }

  // Invarian: mesti sentiasa ada sekurang-kurangnya seorang SUPERADMIN yang ACTIVE
  var after = users.map(function (u) {
    if (u !== target) return u;
    var c = Object.assign({}, u);
    changes.forEach(function (ch) { if (ch.column === 'role_code') c.role_code = ch.newValue; if (ch.column === 'status') c.status = ch.newValue; });
    return c;
  });
  var count = function (list) { return list.filter(function (u) { return str_(u.status) === 'ACTIVE' && str_(u.role_code) === 'SUPERADMIN'; }).length; };
  if (changes.length && count(after) === 0) return { ok: false, code: 'LAST_SUPERADMIN' };

  return { ok: true, target: target, changes: changes };
}

/**
 * @param {Object|null} claims  Tuntutan token yang telah disahkan Google (tokeninfo)
 * @param {Array<Object>} users Baris USERS (objek ikut nama lajur)
 * @param {number} nowSec       Masa sekarang (saat epoch)
 * @param {string} clientId     OAuth Client ID kita
 * @return {{ok:boolean, code?:string, user?:Object, needsBind?:boolean}}
 */
function evaluateLogin_(claims, users, nowSec, clientId) {
  if (!claims || typeof claims !== 'object') return { ok: false, code: 'TOKEN_INVALID' };
  if (claims.aud !== clientId) return { ok: false, code: 'TOKEN_INVALID' };
  if (ERPK.ISSUERS.indexOf(claims.iss) < 0) return { ok: false, code: 'TOKEN_INVALID' };
  var exp = Number(claims.exp);
  if (!isFinite(exp) || exp <= nowSec) return { ok: false, code: 'TOKEN_INVALID' };
  var sub = str_(claims.sub);
  var email = str_(claims.email).toLowerCase();
  if (!sub || !email) return { ok: false, code: 'TOKEN_INVALID' };
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    return { ok: false, code: 'EMAIL_NOT_VERIFIED' };
  }

  // 1) Padanan ikut google_subject_id (identiti tetap)
  var bySub = users.filter(function (u) { return str_(u.google_subject_id) === sub; });
  // 2) Jika belum terikat: padanan ikut emel, hanya pada baris yang subject-nya KOSONG
  var byEmail = users.filter(function (u) { return str_(u.email).toLowerCase() === email; });

  var user = null, needsBind = false;
  if (bySub.length > 1) return { ok: false, code: 'DUPLICATE_USER' };
  if (bySub.length === 1) {
    user = bySub[0];
  } else {
    if (byEmail.length > 1) return { ok: false, code: 'DUPLICATE_USER' };
    if (byEmail.length === 0) return { ok: false, code: 'NOT_REGISTERED' };
    user = byEmail[0];
    if (str_(user.google_subject_id) !== '') {
      // Emel sama tetapi Google ID berbeza -> tolak (akaun dikitar semula / dirampas)
      return { ok: false, code: 'SUBJECT_MISMATCH', user: user };
    }
    needsBind = true;
  }

  if (str_(user.status) !== 'ACTIVE') return { ok: false, code: 'INACTIVE', user: user };
  if (ERPK.ROLES.indexOf(str_(user.role_code)) < 0) return { ok: false, code: 'ROLE_INVALID', user: user };
  return { ok: true, user: user, needsBind: needsBind };
}

/* ───────────── Google token ───────────── */

function fetchTokenClaims_(idToken) {
  // tokeninfo = Google menyemak tandatangan & tamat tempoh bagi pihak kita.
  // Aud/iss/exp/email_verified tetap disemak semula dalam evaluateLogin_.
  var res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) return null;
  try { return JSON.parse(res.getContentText()); } catch (e) { return null; }
}

/* ───────────── Had kadar log masuk gagal ───────────── */

/**
 * Kunci kaunter = SHA-256(sub Google) bagi token yang LULUS semakan asas (aud/iss/exp/sub). Sub tidak boleh
 * dipalsukan, jadi seseorang tidak boleh menyekat akaun orang lain. Token tanpa identiti yang boleh dipercayai
 * tidak mempunyai kaunter per-identiti (Apps Script tidak mendedahkan IP klien); ia dikira dalam had global
 * (floodFailed_). Kaunter ialah anggaran (CacheService, bukan atomik): kawalan anti-penyalahgunaan,
 * bukan sempadan keselamatan.
 * @return {string} kunci cache, atau '' jika tiada identiti yang boleh dipercayai
 */
function loginLimitKey_(claims, nowSec, clientId) {
  if (!claims || typeof claims !== 'object') return '';
  if (claims.aud !== clientId) return '';
  if (ERPK.ISSUERS.indexOf(claims.iss) < 0) return '';
  var exp = Number(claims.exp);
  if (!isFinite(exp) || exp <= nowSec) return '';
  var sub = str_(claims.sub);
  return sub ? 'RL_' + sha256Hex_(sub) : '';
}
function loginFailCount_(key) {
  var n = parseInt(CacheService.getScriptCache().get(key), 10);
  return isFinite(n) && n > 0 ? n : 0;
}
function loginFailed_(key) {
  var n = loginFailCount_(key) + 1;
  CacheService.getScriptCache().put(key, String(n), ERPK.LOGIN_FAIL_WINDOW_SEC);
  return n;
}
function loginClear_(key) {
  CacheService.getScriptCache().remove(key);
}

/**
 * Had global banjir token (DEC-036). Apa yang dikira: token tanpa identiti yang boleh dipercayai (ditolak Google,
 * aud/iss/exp/sub salah) dan percubaan daripada identiti yang SUDAH disekat. Setiap satu masih memakan satu UrlFetch
 * (kuota harian terhad), jadi pemanggil boleh membakar kuota tanpa sebarang kaunter per-identiti. Kegagalan biasa
 * pengguna sebenar (NOT_REGISTERED, INACTIVE dsb.) TIDAK dikira di sini supaya salah log masuk beberapa guru tidak
 * mengunci semua orang. Tingkap tetap TOKEN_FLOOD_WINDOW_SEC dari kegagalan pertama; apabila bilangan mencapai
 * TOKEN_FLOOD_MAX, SEMUA log masuk baharu ditolak (RATE_LIMITED) tanpa UrlFetch sehingga tingkap tamat.
 * Kos yang diterima: penyerang yang terus membanjiri boleh menghalang log masuk baharu (bukan sesi sedia ada),
 * tetapi tidak boleh menghabiskan kuota UrlFetch. Kaunter ialah anggaran (CacheService, bukan atomik).
 * Nilai cache = "bilangan:saat_mula".
 */
function floodState_(nowSec) {
  var raw = CacheService.getScriptCache().get(ERPK.FLOOD_KEY);
  if (!raw) return { n: 0, start: nowSec };
  var p = String(raw).split(':');
  var n = parseInt(p[0], 10), start = parseInt(p[1], 10);
  if (!isFinite(n) || n < 1 || !isFinite(start) || nowSec - start >= ERPK.TOKEN_FLOOD_WINDOW_SEC) return { n: 0, start: nowSec };
  return { n: n, start: start };
}
function floodCount_(nowSec) {
  return floodState_(nowSec).n;
}
function floodFailed_(nowSec) {
  var s = floodState_(nowSec);
  var n = s.n + 1;
  var ttl = Math.max(1, ERPK.TOKEN_FLOOD_WINDOW_SEC - (nowSec - s.start));
  CacheService.getScriptCache().put(ERPK.FLOOD_KEY, n + ':' + s.start, ttl);
  if (n === ERPK.TOKEN_FLOOD_MAX) {
    // Satu baris sahaja bagi setiap sekatan. Ralat audit tidak boleh menghalang sekatan itu sendiri.
    try {
      auditChange_({ user_id: 'SYSTEM', email: '' }, 'LOGIN_FLOOD_BLOCKED', '', '', '',
        'Semua log masuk baharu disekat sehingga ' + ttl + ' saat selepas ' + n + ' token tanpa identiti dipercayai/percubaan disekat');
    } catch (e) { console.error('flood audit: ' + (e && e.message)); }
  }
  return n;
}

/* ───────────── Sesi (CacheService, token rawak, simpan hash sahaja) ───────────── */

function createSession_(user) {
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); // 64 aksara
  CacheService.getScriptCache().put(
    sessKey_(token),
    // Ikat sesi pada user_id DAN google_subject_id: jika baris USERS diubah/dinomborkan semula, sesi lama tidak sah
    JSON.stringify({ user_id: user.user_id, sub: str_(user.google_subject_id), iat: nowSec_() }),
    ERPK.SESSION_TTL_SEC
  );
  return token;
}

function getSession_(token) {
  if (typeof token !== 'string' || token.length !== 64) return null;
  var raw = CacheService.getScriptCache().get(sessKey_(token));
  if (!raw) return null;
  var sess;
  try { sess = JSON.parse(raw); } catch (e) { return null; }
  // Semak semula USERS setiap kali supaya INACTIVE berkuat kuasa serta-merta
  var rows = usersTable_().rows;
  var user = rows.filter(function (u) { return str_(u.user_id) === str_(sess.user_id); })[0];
  if (!user || str_(user.status) !== 'ACTIVE' || ERPK.ROLES.indexOf(str_(user.role_code)) < 0) return null;
  // Gagal-tutup: sesi tanpa subject (dikeluarkan sebelum pengikatan ini wujud) atau subject tidak sepadan ditolak
  if (!str_(sess.sub) || str_(sess.sub) !== str_(user.google_subject_id)) return null;
  return user;
}

function sessKey_(token) {
  return 'S_' + sha256Hex_(token);
}

function sha256Hex_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + ((b < 0 ? b + 256 : b)).toString(16)).slice(-2); }).join('');
}

/* ───────────── Akses sheet eRPK_DATA ───────────── */

function openData_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('SPREADSHEET_ID belum ditetapkan');
  return SpreadsheetApp.openById(id);
}

function usersTable_() {
  var sh = openData_().getSheetByName('USERS');
  if (!sh) throw new Error('Tab USERS tiada');
  var values = sh.getDataRange().getValues();
  var header = values[0].map(String);
  if (header.join('|') !== ERPK.USERS_HEADER.join('|')) {
    throw new Error('Header USERS tidak sepadan skema v1'); // jangan teka
  }
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var o = { _row: i + 1 };
    header.forEach(function (h, c) { o[h] = values[i][c]; });
    if (str_(o.user_id) || str_(o.email)) rows.push(o);
  }
  return { sheet: sh, header: header, rows: rows };
}

function bindSubject_(user, sub) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var t = usersTable_();
    var iSub = t.header.indexOf('google_subject_id') + 1;
    var iUpdBy = t.header.indexOf('updated_by') + 1;
    var iUpdAt = t.header.indexOf('updated_at') + 1;
    var cell = t.sheet.getRange(user._row, iSub);
    var current = str_(cell.getValue());
    if (current === sub) return;                       // sudah terikat (lumba)
    if (current !== '') throw new Error('SUBJECT_RACE');
    // WAJIB teks: ID Google ~21 digit akan rosak jika Sheets tukar jadi nombor
    cell.setNumberFormat('@').setValue(sub);
    t.sheet.getRange(user._row, iUpdBy).setValue('SYSTEM_LOGIN_BIND');
    t.sheet.getRange(user._row, iUpdAt).setValue(isoNow_());
    user.google_subject_id = sub;
  } finally {
    lock.releaseLock();
  }
}

function audit_(user, action, oldValue, reason) {
  auditChange_(user, action, str_(user.user_id), oldValue, '', reason);
}

/** Tulis satu baris AUDIT_LOG. entityId = pengguna yang terkesan (boleh berbeza daripada pelaku). */
function auditChange_(actor, action, entityId, oldValue, newValue, reason) {
  var sh = openData_().getSheetByName('AUDIT_LOG');
  if (!sh) throw new Error('Tab AUDIT_LOG tiada');
  var header = sh.getRange(1, 1, 1, ERPK.AUDIT_HEADER.length).getValues()[0].map(String);
  if (header.join('|') !== ERPK.AUDIT_HEADER.join('|')) throw new Error('Header AUDIT_LOG tidak sepadan');
  var now = isoNow_();
  sh.appendRow([
    'AUD-' + Utilities.formatDate(new Date(), ERPK.TZ, 'yyyyMMddHHmmss') + '-' + Utilities.getUuid().slice(0, 8),
    str_(actor.user_id), str_(actor.email), action, 'USER', str_(entityId),
    safeCell_(oldValue), safeCell_(newValue), safeCell_(reason), Utilities.getUuid(), now
  ]);
}

/** Cubaan akses terhad oleh pengguna yang sah tetapi bukan SUPERADMIN: diaudit, dihadkan supaya tidak membanjiri log. */
function auditDenied_(user, action) {
  var cache = CacheService.getScriptCache();
  var key = 'AD_' + str_(user.user_id);
  if (cache.get(key)) return;
  cache.put(key, '1', ERPK.DENIED_AUDIT_THROTTLE_SEC);
  auditChange_(user, 'ACCESS_DENIED', str_(user.user_id), '', '', 'Cuba akses ' + str_(action).slice(0, 30) + ' tanpa peranan SUPERADMIN');
}

/** Nilai yang bermula dengan = + - @ akan ditafsir sebagai formula oleh Sheets: jadikan teks. */
function safeCell_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/* ───────────── Pembantu ───────────── */

function publicUser_(u) {
  return { displayName: str_(u.display_name), email: str_(u.email), role: str_(u.role_code) };
}
/** Untuk skrin Urus Pengguna sahaja. google_subject_id TIDAK didedahkan; hanya sama ada sudah log masuk. */
function adminUser_(u) {
  return {
    userId: str_(u.user_id), displayName: str_(u.display_name), email: str_(u.email),
    role: str_(u.role_code), status: str_(u.status), signedInBefore: str_(u.google_subject_id) !== ''
  };
}
function fail_(code, field) {
  var o = { ok: false, code: code };
  if (field) o.field = field;
  return o;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function nowSec_() { return Math.floor(Date.now() / 1000); }
function isoNow_() { return Utilities.formatDate(new Date(), ERPK.TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"); }
