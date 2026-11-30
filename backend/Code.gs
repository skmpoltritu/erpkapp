/**
 * eRPK — Backend log masuk (Google Apps Script)
 *
 * Skop versi ini: SAHKAN Google ID token -> semak USERS (mesti ACTIVE) -> keluarkan sesi.
 * Tiada kata laluan disimpan. Tiada pengiraan markah di sini.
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
  var claims = fetchTokenClaims_(idToken);
  var table = usersTable_();
  var d = evaluateLogin_(claims, table.rows, nowSec_(), ERPK.CLIENT_ID);

  if (!d.ok) {
    // Hanya rekod audit untuk pengguna yang DIKENALI. NOT_REGISTERED/TOKEN_INVALID tidak
    // diaudit supaya sesiapa dengan akaun Google tidak boleh membanjiri AUDIT_LOG.
    if (d.user) audit_(d.user, 'LOGIN_DENIED', '', d.code);
    return fail_(d.code);
  }

  if (d.needsBind) {
    bindSubject_(d.user, String(claims.sub));
    audit_(d.user, 'SUBJECT_BOUND', '', 'Pengikatan google_subject_id pada log masuk pertama');
  }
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

/* ───────────── Logik keputusan (fungsi tulen, diuji di luar GAS) ───────────── */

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

/* ───────────── Sesi (CacheService, token rawak, simpan hash sahaja) ───────────── */

function createSession_(user) {
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); // 64 aksara
  CacheService.getScriptCache().put(
    sessKey_(token),
    JSON.stringify({ user_id: user.user_id, iat: nowSec_() }),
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
  var sh = openData_().getSheetByName('AUDIT_LOG');
  if (!sh) throw new Error('Tab AUDIT_LOG tiada');
  var header = sh.getRange(1, 1, 1, ERPK.AUDIT_HEADER.length).getValues()[0].map(String);
  if (header.join('|') !== ERPK.AUDIT_HEADER.join('|')) throw new Error('Header AUDIT_LOG tidak sepadan');
  var now = isoNow_();
  sh.appendRow([
    'AUD-' + Utilities.formatDate(new Date(), ERPK.TZ, 'yyyyMMddHHmmss') + '-' + Utilities.getUuid().slice(0, 8),
    str_(user.user_id), str_(user.email), action, 'USER', str_(user.user_id),
    oldValue || '', '', reason || '', Utilities.getUuid(), now
  ]);
}

/* ───────────── Pembantu ───────────── */

function publicUser_(u) {
  return { displayName: str_(u.display_name), email: str_(u.email), role: str_(u.role_code) };
}
function fail_(code) { return { ok: false, code: code }; }
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function nowSec_() { return Math.floor(Date.now() / 1000); }
function isoNow_() { return Utilities.formatDate(new Date(), ERPK.TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"); }
