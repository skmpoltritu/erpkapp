/**
 * eRPK — Backend log masuk (Google Apps Script)
 *
 * Skop versi ini: SAHKAN Google ID token -> semak USERS (mesti ACTIVE) -> keluarkan sesi,
 * serta urus pengguna (users.list / users.create / users.update) untuk SUPERADMIN sahaja.
 * Data akademik: catalog.get dan grid.get BACA SAHAJA; semua peranan aktif nampak semua kelas buat sementara (keputusan Owner 1 Dis 2026, DEC-038).
 * Penulisan markah item: marks.set sahaja (PROVISIONAL, branch dev/marks-entry). TERTUTUP secara lalai: hanya kelas yang disenaraikan dalam
 * Script property MARKS_WRITE_CLASSES boleh ditulis. Tiada pengiraan markah (KA/PA/Akhir) dan tiada penulisan KA/PA di sini.
 * Nombor IC tidak pernah dibaca ke dalam objek dan tidak dihantar ke pelayar.
 * Tiada kata laluan disimpan.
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
                 'entity_id', 'old_value', 'new_value', 'reason', 'request_id', 'created_at'],
  MARKS_GATE_PROP: 'MARKS_WRITE_CLASSES', // senarai class_id (dipisah koma/ruang) yang BOLEH ditulis; kosong/tiada = semua tertutup
  MARK_BATCH_MAX: 40,                      // had perubahan bagi satu permintaan marks.set
  MARK_DECIMALS: 2,                        // markah berangka: paling banyak 2 tempat perpuluhan (belum disahkan penyelaras)
  MARK_SOURCE: 'WEB',
  GRID_CACHE_TTL_SEC: 30,                 // data grid sahaja; sesi, peranan, kelas, unit dan pintu tulis dibaca segar
  GRID_CACHE_MAX_BYTES: 95000,            // di bawah had CacheService 100 KB; payload besar dibaca tanpa cache
  MARK_REQUIRED: ['mark_attempt_id', 'enrolment_id', 'assessment_definition_id', 'attempt_no', 'numeric_score', 'status_value',
                  'active_for_calculation', 'entry_status', 'entered_by', 'entered_at', 'updated_by', 'updated_at', 'source', 'notes'],
  STATUS_VALUES: ['BELUM_DINILAI', 'TELAH_DINILAI']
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
      case 'catalog.get':  out = handleCatalogGet_(req);  break;
      case 'grid.get':     out = handleGridGet_(req);     break;
      case 'marks.set':    out = handleMarksSet_(req);    break;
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

/* ───────────── Data akademik (BACA SAHAJA) ─────────────
 * Sesi sah diperlukan; semua peranan aktif boleh baca semua kelas (keputusan Owner 1 Dis 2026, sementara sehingga tugasan cikgu dibina: DEC-037).
 * Hanya lajur dalam DATA_COLS dibaca ke dalam objek. ic_number SENGAJA tiada, jadi tidak boleh sampai ke pelayar.
 * Tiada penulisan, tiada pengiraan markah (KA/PA/Akhir belum disahkan). */

var DATA_COLS = {
  CLASSES: ['class_id', 'class_code', 'class_name', 'intake_code', 'academic_year', 'status'],
  ACADEMIC_UNITS: ['academic_unit_id', 'academic_group', 'unit_code', 'unit_name', 'sequence', 'status'],
  ASSESSMENT_DEFINITIONS: ['assessment_definition_id', 'academic_unit_id', 'assessment_type', 'item_no', 'display_label',
                           'value_type', 'max_score', 'required', 'sequence', 'status'],
  ENROLMENTS: ['enrolment_id', 'student_id', 'class_id', 'enrolment_status', 'display_order'],
  STUDENTS: ['student_id', 'matrix_number', 'official_name', 'status'],
  MARK_ATTEMPTS: ['enrolment_id', 'assessment_definition_id', 'attempt_no', 'numeric_score', 'status_value',
                  'active_for_calculation', 'updated_at'],
  RPK_STATUS: ['enrolment_id', 'rpk_status', 'locked']
};
var CLASS_ID_RE = /^CLS-\d{6}$/;
var UNIT_CODE_RE = /^[A-Z0-9_]{1,30}$/;
var GROUP_ORDER = ['CORE_ABILITIES', 'TVET', 'MODUL_TERAS'];

function handleCatalogGet_(req) {
  if (!getSession_(req.sessionToken)) return fail_('SESSION_INVALID');
  var classes = readTable_('CLASSES').map(function (c) {
    return { classId: str_(c.class_id), code: str_(c.class_code), name: str_(c.class_name),
             intake: str_(c.intake_code), year: str_(c.academic_year), status: str_(c.status) };
  }).sort(function (a, b) { return a.classId < b.classId ? -1 : 1; });
  var units = readTable_('ACADEMIC_UNITS').filter(function (u) { return str_(u.status) === 'ACTIVE'; }).map(function (u) {
    return { unitId: str_(u.academic_unit_id), group: str_(u.academic_group), code: str_(u.unit_code),
             name: str_(u.unit_name), sequence: num_(u.sequence) };
  }).sort(function (a, b) {
    var ga = groupRank_(a.group), gb = groupRank_(b.group);
    return ga !== gb ? ga - gb : (a.sequence - b.sequence || (a.code < b.code ? -1 : 1));
  });
  return { ok: true, classes: classes, units: units };
}

function handleGridGet_(req) {
  var user = getSession_(req.sessionToken);
  if (!user) return fail_('SESSION_INVALID');
  if (typeof req.classId !== 'string' || !CLASS_ID_RE.test(req.classId)) return fail_('BAD_REQUEST', 'classId');
  if (typeof req.unitCode !== 'string' || !UNIT_CODE_RE.test(req.unitCode)) return fail_('BAD_REQUEST', 'unitCode');

  // Satu pemegang fail untuk semua tab akademik. Kelas/unit tidak dicache: status kawalan mesti segar.
  var data = openData_();
  var cls = readTable_('CLASSES', data).filter(function (c) { return str_(c.class_id) === req.classId; })[0];
  if (!cls) return fail_('NOT_FOUND', 'classId');
  var unit = readTable_('ACADEMIC_UNITS', data).filter(function (u) {
    return str_(u.unit_code) === req.unitCode && str_(u.status) === 'ACTIVE';
  })[0];
  if (!unit) return fail_('NOT_FOUND', 'unitCode');

  var unitId = str_(unit.academic_unit_id);
  var grid = gridData_(data, req.classId, req.unitCode, unitId);
  var why = marksEditState_(user, cls, req.unitCode); // jangan cache kebenaran atau pintu tulis
  return {
    ok: true,
    cls: { classId: str_(cls.class_id), code: str_(cls.class_code), name: str_(cls.class_name),
           intake: str_(cls.intake_code), year: str_(cls.academic_year), status: str_(cls.status) },
    unit: { unitId: unitId, group: str_(unit.academic_group), code: str_(unit.unit_code), name: str_(unit.unit_name) },
    items: grid.items, students: grid.students, marks: grid.marks, rpk: grid.rpk, updatedAt: grid.updatedAt,
    edit: { on: why === '', why: why }
  };
}

/** Hanya snapshot data kelas/unit. Semakan sesi/peranan dan metadata kawalan dibuat sebelum memanggil ini. */
function gridCacheKey_(classId, unitCode) { return 'GRID_v1:' + classId + ':' + unitCode; }

function readGridCache_(cache, key, unitId) {
  try {
    var entry = JSON.parse(cache.get(key));
    var g = entry && entry.grid;
    if (entry && entry.unitId === unitId && g && Array.isArray(g.items) && Array.isArray(g.students) &&
        g.marks && typeof g.marks === 'object' && g.rpk && typeof g.rpk === 'object' && typeof g.updatedAt === 'string') return g;
  } catch (e) { /* cache hilang/rosak/gagal: baca sumber semula, jangan log payload */ }
  return null;
}

function gridData_(data, classId, unitCode, unitId) {
  var cache = CacheService.getScriptCache(), key = gridCacheKey_(classId, unitCode);
  var grid = readGridCache_(cache, key, unitId);
  if (grid) return grid;
  // Hanya pengisian cache perlu kunci yang sama dengan marks.set.
  var lock = LockService.getScriptLock();
  // Jangan beratur lama di belakang kelas lain. Bacaan ini mungkin bertindih dengan writer,
  // jadi pulangkan terus tanpa mengisi cache dan tanpa melepaskan kunci yang tidak kita miliki.
  if (!lock.tryLock(2000)) return buildGrid_(data, classId, unitId);
  try {
    grid = readGridCache_(cache, key, unitId);
    if (grid) return grid; // permintaan lain mungkin sudah mengisi ketika kita menunggu
    grid = buildGrid_(data, classId, unitId);
    try {
      var raw = JSON.stringify({ unitId: unitId, grid: grid });
      if (Utilities.newBlob(raw).getBytes().length <= ERPK.GRID_CACHE_MAX_BYTES) cache.put(key, raw, ERPK.GRID_CACHE_TTL_SEC);
    } catch (e) { /* cache hanya untuk kelajuan; respons segar tetap dipulangkan */ }
    return grid;
  } finally {
    lock.releaseLock();
  }
}

/** Panggil dalam kunci tulis SEBELUM mutasi. Jika invalidasi gagal, tiada markah boleh berubah. */
function invalidateGridCache_(classId, unitCode) {
  CacheService.getScriptCache().remove(gridCacheKey_(classId, unitCode));
}

function buildGrid_(data, classId, unitId) {
  var items = readTable_('ASSESSMENT_DEFINITIONS', data).filter(function (d) {
    return str_(d.academic_unit_id) === unitId && str_(d.status) === 'ACTIVE';
  }).sort(function (a, b) { return num_(a.sequence) - num_(b.sequence); }).map(function (d) {
    return { id: str_(d.assessment_definition_id), type: str_(d.assessment_type), no: num_(d.item_no), label: str_(d.display_label),
             valueType: str_(d.value_type), max: num_(d.max_score), required: isTrue_(d.required) };
  });
  var itemById = {};
  items.forEach(function (i) { itemById[i.id] = i; });

  var enrolments = readTable_('ENROLMENTS', data).filter(function (e) { return str_(e.class_id) === classId; })
    .sort(function (a, b) {
      var oa = num_(a.display_order), ob = num_(b.display_order);
      return oa !== ob ? oa - ob : (str_(a.enrolment_id) < str_(b.enrolment_id) ? -1 : 1);
    });
  var studentById = {};
  readTable_('STUDENTS', data).forEach(function (s) { studentById[str_(s.student_id)] = s; });
  var students = enrolments.map(function (e) {
    var s = studentById[str_(e.student_id)] || {};
    return { enrolmentId: str_(e.enrolment_id), studentId: str_(e.student_id), matrix: str_(s.matrix_number),
             name: str_(s.official_name), status: str_(e.enrolment_status) };
  });
  var enrSet = {};
  students.forEach(function (s) { enrSet[s.enrolmentId] = true; });

  var best = {}, total = {}, updatedAt = '', updatedMs = -Infinity;
  readTable_('MARK_ATTEMPTS', data).forEach(function (m) {
    var e = str_(m.enrolment_id), d = str_(m.assessment_definition_id);
    if (!enrSet[e] || !itemById[d]) return;
    var key = e + '|' + d;
    total[key] = (total[key] || 0) + 1;
    if (!isTrue_(m.active_for_calculation)) return;
    var n = num_(m.attempt_no);
    if (best[key] && best[key].n >= n) return;
    best[key] = { e: e, d: d, n: n, raw: m };
  });
  var marks = {};
  Object.keys(best).forEach(function (key) {
    var b = best[key], m = b.raw, item = itemById[b.d];
    var cell = markCell_(m, item);
    cell.n = b.n; cell.t = total[key];
    var u = str_(m.updated_at), ut = Date.parse(u);
    if (!isNaN(ut) && ut > updatedMs) { updatedMs = ut; updatedAt = u; } // banding ikut masa, bukan teks
    (marks[b.e] = marks[b.e] || {})[b.d] = cell;
  });

  var rpk = {};
  readTable_('RPK_STATUS', data).forEach(function (r) {
    var e = str_(r.enrolment_id);
    if (enrSet[e]) rpk[e] = { status: str_(r.rpk_status), locked: isTrue_(r.locked) };
  });

  return { items: items, students: students, marks: marks, rpk: rpk, updatedAt: updatedAt };
}

/** Satu sel markah. 0 kekal 0 (bukan kosong). Nilai tidak dikenali TIDAK dinormalkan senyap: ditanda bad dan dipaparkan sebagai ralat. */
function markCell_(m, item) {
  var cell = { s: null, k: '' };
  var rawScore = str_(m.numeric_score), rawStatus = str_(m.status_value);
  if (rawScore !== '') {
    var x = Number(rawScore);
    if (isFinite(x)) {
      cell.s = x;
      if (x < 0 || (item.max > 0 && x > item.max)) cell.bad = true;
    } else { cell.bad = true; }
  }
  if (rawStatus !== '') {
    cell.k = rawStatus.slice(0, 40);
    if (rawStatus !== 'BELUM_DINILAI' && rawStatus !== 'TELAH_DINILAI') cell.bad = true;
  }
  return cell;
}

/* ───────────── Penulisan markah item: marks.set (PROVISIONAL, belum disahkan penyelaras) ─────────────
 * Hanya markah item (NUMERIC 0..max, 2 tp; STATUS = BELUM_DINILAI/TELAH_DINILAI). TIADA pengiraan, TIADA KA/PA/Akhir.
 * Pintu: Script property MARKS_WRITE_CLASSES (class_id dipisah koma). Kosong/tiada = semua tertutup. Kelas bukan ACTIVE ditolak.
 * Sel sedia ada dikemas kini di tempat (pembetulan, diaudit). Sel baharu = attempt 1. Percubaan ke-2 BUKAN di sini.
 * Konflik: klien hantar nilai asas (base) yang dia nampak; jika sel sudah berubah, baris itu ditolak (CONFLICT) dan tidak ditimpa.
 * Semua dalam satu kunci skrip; setiap perubahan diaudit (entity MARK); jika audit gagal, semua perubahan permintaan ini digulung balik. */

var ENR_ID_RE = /^ENR-\d{6}$/;
var ASD_ID_RE = /^ASD-\d{6}$/;

function marksGateOpen_(classId) {
  var raw = str_(PropertiesService.getScriptProperties().getProperty(ERPK.MARKS_GATE_PROP));
  return raw !== '' && raw.split(/[\s,;]+/).indexOf(classId) >= 0;
}

/** Sementara semua peranan aktif boleh (selari dengan bacaan, DEC-038). Disempitkan oleh tugasan cikgu (DEC-037) kelak. */
function canEnterMarks_(user, classId, unitCode) {
  return ERPK.ROLES.indexOf(str_(user.role_code)) >= 0;
}

/** '' = boleh tulis; selain itu kod sebab. Kelas = baris CLASSES. */
function marksEditState_(user, cls, unitCode) {
  var classId = str_(cls.class_id);
  if (!marksGateOpen_(classId)) return 'WRITE_DISABLED';
  if (str_(cls.status) !== 'ACTIVE') return 'CLASS_CLOSED';
  if (!canEnterMarks_(user, classId, unitCode)) return 'FORBIDDEN';
  return '';
}

function marksTable_() {
  var sh = openData_().getSheetByName('MARK_ATTEMPTS');
  if (!sh) throw new Error('Tab MARK_ATTEMPTS tiada');
  var values = sh.getDataRange().getValues();
  var header = (values[0] || []).map(String);
  ERPK.MARK_REQUIRED.forEach(function (c) {
    if (header.indexOf(c) < 0) throw new Error('Lajur ' + c + ' tiada dalam MARK_ATTEMPTS'); // gagal-tutup
  });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var o = { _row: r + 1 };
    ERPK.MARK_REQUIRED.forEach(function (c) { o[c] = values[r][header.indexOf(c)]; });
    if (str_(o.mark_attempt_id) !== '') rows.push(o);
  }
  return { sheet: sh, header: header, rows: rows };
}

/** Nilai klien -> {ok, s, k} ternormal, atau {ok:false}. v = null (kosongkan) | nombor | teks status. Fungsi tulen. */
function normalizeMarkValue_(item, v) {
  if (item.valueType === 'NUMERIC') {
    if (v === null) return { ok: true, s: null, k: '' };
    if (typeof v !== 'number' || !isFinite(v) || v < 0) return { ok: false };
    if (!(item.max > 0) || v > item.max) return { ok: false };
    var scaled = v * Math.pow(10, ERPK.MARK_DECIMALS);
    if (Math.abs(scaled - Math.round(scaled)) > 1e-7) return { ok: false };
    return { ok: true, s: Math.round(scaled) / Math.pow(10, ERPK.MARK_DECIMALS), k: '' };
  }
  if (item.valueType === 'STATUS') {
    if (v === null) return { ok: true, s: null, k: '' };
    if (typeof v !== 'string' || ERPK.STATUS_VALUES.indexOf(v) < 0) return { ok: false };
    return { ok: true, s: null, k: v };
  }
  return { ok: false };
}

function sameCell_(a, b) { return a.s === b.s && a.k === b.k; }
function fmtMark_(c) { return c.k !== '' ? c.k : (c.s === null ? '' : String(c.s)); }
function cellOfRow_(row) {
  var rs = str_(row.numeric_score);
  var x = rs === '' ? null : Number(rs);
  return { s: x !== null && isFinite(x) ? x : null, k: str_(row.status_value) };
}

/** Keputusan satu perubahan. Fungsi tulen: {r:'REJECTED',code} | {r:'CONFLICT'} | {r:'NOOP'} | {r:'APPLY',kind,to}.
 *  enrol = baris ENROLMENTS kelas ini (atau undefined); locked = RPK terkunci; cur = {s,k,row} sel aktif atau null; hasRows = ada baris walau tidak aktif. */
function evaluateMarkChange_(ch, item, enrol, locked, cur, hasRows) {
  if (!enrol) return { r: 'REJECTED', code: 'NOT_IN_CLASS' };
  if (str_(enrol.enrolment_status) !== 'ACTIVE') return { r: 'REJECTED', code: 'ENROLMENT_INACTIVE' };
  if (locked) return { r: 'REJECTED', code: 'LOCKED' };
  if (!item) return { r: 'REJECTED', code: 'BAD_ITEM' };
  var to = normalizeMarkValue_(item, ch.v);
  if (!to.ok) return { r: 'REJECTED', code: 'BAD_VALUE' };
  if (hasRows && !cur) return { r: 'REJECTED', code: 'NO_ACTIVE_ATTEMPT' }; // data pelik: jangan teka
  var now = cur ? { s: cur.s, k: cur.k } : { s: null, k: '' };
  if (sameCell_(to, now)) return { r: 'NOOP' };            // sudah bernilai itu: ulang-hantar selamat (idempoten), walaupun nilai asas klien lapuk
  if (!sameCell_(ch.base, now)) return { r: 'CONFLICT' };
  if (!cur) return { r: 'APPLY', kind: 'CREATE', to: to };
  return { r: 'APPLY', kind: (to.s === null && to.k === '') ? 'CLEAR' : 'UPDATE', to: to };
}

/** Bentuk permintaan. Mengembalikan senarai perubahan bersih atau null jika salah bentuk (klien rosak, bukan ralat pengguna). */
function parseMarkChanges_(arr) {
  if (!Array.isArray(arr) || arr.length < 1 || arr.length > ERPK.MARK_BATCH_MAX) return null;
  var seen = {}, out = [];
  for (var i = 0; i < arr.length; i++) {
    var c = arr[i];
    if (!c || typeof c !== 'object' || typeof c.e !== 'string' || !ENR_ID_RE.test(c.e) ||
        typeof c.d !== 'string' || !ASD_ID_RE.test(c.d)) return null;
    var v = c.v;
    if (!(v === null || (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && v.length <= 40))) return null;
    var b = c.b;
    if (!b || typeof b !== 'object' || !(b.s === null || (typeof b.s === 'number' && isFinite(b.s))) ||
        typeof b.k !== 'string' || b.k.length > 40) return null;
    var key = c.e + '|' + c.d;
    if (seen[key]) return null;
    seen[key] = true;
    out.push({ e: c.e, d: c.d, v: v, base: { s: b.s, k: b.k } });
  }
  return out;
}

function handleMarksSet_(req) {
  var user = getSession_(req.sessionToken);
  if (!user) return fail_('SESSION_INVALID');
  if (typeof req.classId !== 'string' || !CLASS_ID_RE.test(req.classId)) return fail_('BAD_REQUEST', 'classId');
  if (typeof req.unitCode !== 'string' || !UNIT_CODE_RE.test(req.unitCode)) return fail_('BAD_REQUEST', 'unitCode');
  var changes = parseMarkChanges_(req.changes);
  if (!changes) return fail_('BAD_REQUEST', 'changes');
  if (!marksGateOpen_(req.classId)) return fail_('WRITE_DISABLED');

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  var undo = [], audited = [], cacheInvalidated = false;
  try {
    user = getSession_(req.sessionToken); // peranan/status mungkin berubah ketika menunggu kunci
    if (!user) return fail_('SESSION_INVALID');
    var data = openData_();
    var cls = readTable_('CLASSES', data).filter(function (c) { return str_(c.class_id) === req.classId; })[0];
    if (!cls) return fail_('NOT_FOUND', 'classId');
    var why = marksEditState_(user, cls, req.unitCode);
    if (why) return fail_(why);
    var unit = readTable_('ACADEMIC_UNITS', data).filter(function (u) {
      return str_(u.unit_code) === req.unitCode && str_(u.status) === 'ACTIVE';
    })[0];
    if (!unit) return fail_('NOT_FOUND', 'unitCode');
    var unitId = str_(unit.academic_unit_id);

    var itemById = {};
    readTable_('ASSESSMENT_DEFINITIONS', data).forEach(function (d) {
      if (str_(d.academic_unit_id) === unitId && str_(d.status) === 'ACTIVE') {
        itemById[str_(d.assessment_definition_id)] = { valueType: str_(d.value_type), max: num_(d.max_score) };
      }
    });
    var enrById = {};
    readTable_('ENROLMENTS', data).forEach(function (e) { if (str_(e.class_id) === req.classId) enrById[str_(e.enrolment_id)] = e; });
    var lockedById = {};
    readTable_('RPK_STATUS', data).forEach(function (r) {
      lockedById[str_(r.enrolment_id)] = isTrue_(r.locked) || str_(r.rpk_status) === 'FINAL';
    });

    var t = marksTable_();
    var col = function (name) { return t.header.indexOf(name) + 1; };
    var byKey = {}, maxId = 0;
    t.rows.forEach(function (m) {
      var idn = /^MAT-(\d{6})$/.exec(str_(m.mark_attempt_id));
      if (idn) maxId = Math.max(maxId, Number(idn[1]));
      var key = str_(m.enrolment_id) + '|' + str_(m.assessment_definition_id);
      var g = byKey[key] = byKey[key] || { total: 0, best: null };
      g.total++;
      if (isTrue_(m.active_for_calculation) && (!g.best || num_(m.attempt_no) > num_(g.best.attempt_no))) g.best = m;
    });

    var results = [], plan = [];
    changes.forEach(function (ch, i) {
      var key = ch.e + '|' + ch.d;
      var g = byKey[key];
      var cur = g && g.best ? { s: cellOfRow_(g.best).s, k: cellOfRow_(g.best).k } : null;
      var ev = evaluateMarkChange_(ch, itemById[ch.d], enrById[ch.e], lockedById[ch.e] === true, cur, !!g);
      var res = { i: i, r: ev.r };
      if (ev.code) res.code = ev.code;
      if (ev.r === 'CONFLICT' || ev.r === 'NOOP') res.cell = { s: cur ? cur.s : null, k: cur ? cur.k : '', n: g && g.best ? num_(g.best.attempt_no) : 0, t: g ? g.total : 0 };
      if (ev.r === 'APPLY') plan.push({ i: i, ch: ch, ev: ev, g: g });
      results.push(res);
    });

    var at = isoNow_();
    audited = [];
    var reasonOf = function (ch) { return ch.e + ' ' + ch.d + ' ' + req.classId + ' ' + req.unitCode; };
    if (plan.length) {
      invalidateGridCache_(req.classId, req.unitCode); // termasuk cubaan yang kemudian digulung balik
      cacheInvalidated = true;
    }
    plan.forEach(function (p) {
      var ch = p.ch, to = p.ev.to, kind = p.ev.kind, id, old, action;
      if (kind === 'CREATE') {
        maxId++;
        id = 'MAT-' + ('000000' + maxId).slice(-6);
        var row = t.header.map(function () { return ''; });
        var put = function (name, v) { row[t.header.indexOf(name)] = v; };
        put('mark_attempt_id', id); put('enrolment_id', p.ch.e); put('assessment_definition_id', p.ch.d); put('attempt_no', 1);
        put('numeric_score', to.s === null ? '' : to.s); put('status_value', to.k); put('active_for_calculation', true);
        put('entry_status', 'SAVED'); put('entered_by', str_(user.user_id)); put('entered_at', at);
        put('updated_by', str_(user.user_id)); put('updated_at', at); put('source', ERPK.MARK_SOURCE); put('notes', '');
        t.sheet.appendRow(row);
        undo.push({ kind: 'CREATE', id: id });
        old = { s: null, k: '' }; action = 'MARK_CREATED';
      } else {
        var m = p.g.best;
        id = str_(m.mark_attempt_id);
        old = cellOfRow_(m);
        var prev = { row: m._row, score: m.numeric_score, status: m.status_value, by: m.updated_by, at: m.updated_at };
        t.sheet.getRange(m._row, col('numeric_score')).setValue(to.s === null ? '' : to.s);
        t.sheet.getRange(m._row, col('status_value')).setValue(to.k);
        t.sheet.getRange(m._row, col('updated_by')).setValue(str_(user.user_id));
        t.sheet.getRange(m._row, col('updated_at')).setValue(at);
        undo.push({ kind: 'UPDATE', prev: prev });
        action = kind === 'CLEAR' ? 'MARK_CLEARED' : 'MARK_UPDATED';
      }
      auditChange_(user, action, id, fmtMark_(old), fmtMark_(to), reasonOf(ch), 'MARK');
      var n = kind === 'CREATE' ? 1 : num_(p.g.best.attempt_no), tot = kind === 'CREATE' ? 1 : p.g.total;
      results[p.i].r = 'OK';
      results[p.i].cell = { s: to.s, k: to.k, n: n, t: tot };
      audited.push(id);
    });
    return { ok: true, results: results, at: at };
  } catch (err) {
    rollbackMarks_(undo);                       // gulung balik: tiada perubahan tanpa jejak audit
    if (audited.length) {                       // baris audit yang sudah ditulis menerangkan perubahan yang kini dibatalkan: tandakan (usaha terbaik)
      try {
        auditChange_(user, 'MARK_ROLLBACK', audited.join(' ').slice(0, 200), '', '', 'Perubahan digulung balik kerana ralat ' + req.classId + ' ' + req.unitCode, 'MARK');
      } catch (e2) { console.error('MARK_ROLLBACK audit gagal: ' + (e2 && e2.message)); }
    }
    throw err;
  } finally {
    try {
      if (cacheInvalidated) SpreadsheetApp.flush(); // mutasi/gulung balik selesai sebelum cache miss boleh membaca
    } finally {
      lock.releaseLock();
    }
  }
}

function rollbackMarks_(undo) {
  if (!undo.length) return;
  try {
    var t = marksTable_();
    var col = function (name) { return t.header.indexOf(name) + 1; };
    for (var i = undo.length - 1; i >= 0; i--) {
      var u = undo[i];
      if (u.kind === 'CREATE') {
        var again = t.rows.filter(function (m) { return str_(m.mark_attempt_id) === u.id; })[0];
        if (again) t.sheet.deleteRow(again._row);
      } else {
        t.sheet.getRange(u.prev.row, col('numeric_score')).setValue(u.prev.score);
        t.sheet.getRange(u.prev.row, col('status_value')).setValue(u.prev.status);
        t.sheet.getRange(u.prev.row, col('updated_by')).setValue(u.prev.by);
        t.sheet.getRange(u.prev.row, col('updated_at')).setValue(u.prev.at);
      }
    }
  } catch (e) {
    console.error('rollbackMarks_: ' + (e && e.message));
  }
}

function readTable_(name, data) {
  var cols = DATA_COLS[name];
  if (!cols) throw new Error('Jadual tidak dikenali: ' + name);
  var sh = (data || openData_()).getSheetByName(name);
  if (!sh) throw new Error('Tab ' + name + ' tiada');
  // STUDENTS mempunyai IC di antara lajur paparan dan status. Baca header dahulu;
  // data hanya dalam blok lajur yang dibenarkan, jadi nilai IC tidak dibaca pun.
  var values, header, count;
  if (name === 'STUDENTS') {
    count = sh.getLastRow();
    header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  } else {
    values = sh.getDataRange().getValues(); // sekali setiap tab, pemprosesan baris di memori
    header = (values[0] || []).map(String);
  }
  var idx = cols.map(function (c) {
    var i = header.indexOf(c);
    if (i < 0) throw new Error('Lajur ' + c + ' tiada dalam ' + name); // gagal-tutup: jangan teka
    return i;
  });
  if (!values) {
    values = [header];
    for (var row = 1; row < count; row++) values.push([]);
    var ordered = idx.slice().sort(function (a, b) { return a - b; }), blocks = [];
    ordered.forEach(function (col) {
      var last = blocks[blocks.length - 1];
      if (last && col === last.end + 1) last.end = col;
      else blocks.push({ start: col, end: col });
    });
    if (count > 1) blocks.forEach(function (b) {
      var cells = sh.getRange(2, b.start + 1, count - 1, b.end - b.start + 1).getValues();
      cells.forEach(function (r, i) { r.forEach(function (v, j) { values[i + 1][b.start + j] = v; }); });
    });
  }
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var o = {};
    cols.forEach(function (c, k) {
      var v = values[r][idx[k]];
      // Sheets boleh menukar teks tarikh kepada objek Date: jadikan ISO supaya bentuknya tetap dan boleh dibanding
      if (Object.prototype.toString.call(v) === '[object Date]') v = isNaN(v.getTime()) ? '' : v.toISOString();
      o[c] = v;
    });
    if (str_(o[cols[0]]) !== '') rows.push(o);
  }
  return rows;
}

function groupRank_(g) {
  var i = GROUP_ORDER.indexOf(g);
  return i < 0 ? GROUP_ORDER.length : i;
}
function num_(v) {
  var x = Number(str_(v));
  return str_(v) !== '' && isFinite(x) ? x : 0;
}
function isTrue_(v) { return v === true || str_(v).toUpperCase() === 'TRUE'; }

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
function auditChange_(actor, action, entityId, oldValue, newValue, reason, entityType) {
  var sh = openData_().getSheetByName('AUDIT_LOG');
  if (!sh) throw new Error('Tab AUDIT_LOG tiada');
  var header = sh.getRange(1, 1, 1, ERPK.AUDIT_HEADER.length).getValues()[0].map(String);
  if (header.join('|') !== ERPK.AUDIT_HEADER.join('|')) throw new Error('Header AUDIT_LOG tidak sepadan');
  var now = isoNow_();
  sh.appendRow([
    'AUD-' + Utilities.formatDate(new Date(), ERPK.TZ, 'yyyyMMddHHmmss') + '-' + Utilities.getUuid().slice(0, 8),
    str_(actor.user_id), str_(actor.email), action, entityType || 'USER', str_(entityId),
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

