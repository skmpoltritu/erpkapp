// Pembantu ujian backend (MOCK Google). Digunakan oleh tests/users.test.js.
// ERPK_CODE_GS boleh menunjuk ke salinan Code.gs yang diubah (ujian mutasi).
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');

const CLIENT_ID = '773877410297-mfqnsqf4kbbqabiqlnqgjri3gbqienps.apps.googleusercontent.com';
const NOW = Math.floor(Date.now() / 1000);
const USERS_HEADER = ['user_id', 'google_subject_id', 'email', 'display_name', 'role_code', 'status', 'created_by', 'created_at', 'updated_by', 'updated_at'];
const AUDIT_HEADER = ['audit_id', 'actor_user_id', 'actor_email', 'action', 'entity_type', 'entity_id', 'old_value', 'new_value', 'reason', 'request_id', 'created_at'];
const CODE_PATH = process.env.ERPK_CODE_GS || path.join(__dirname, '../backend/Code.gs');

/* Sheet palsu: nombor-seperti-teks jadi Number kecuali sel berformat '@' (meniru Sheets) */
function makeSheet(rows, opts = {}) {
  const data = rows.map(r => r.slice());
  const textCells = new Set(), reads = [];
  const key = (r, c) => r + ',' + c;
  const rangeOf = (r, c, nr = 1, nc = 1) => ({
    getValue: () => (data[r - 1] || [])[c - 1] ?? '',
    getValues: () => {
      reads.push({ row: r, col: c, rows: nr, cols: nc });
      return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] || [])[c - 1 + j] ?? ''));
    },
    setNumberFormat(f) { if (f === '@') textCells.add(key(r, c)); return this; },
    setValue(v) {
      while (data.length < r) data.push([]);
      let out = v;
      if (typeof v === 'string' && /^\d+$/.test(v) && !textCells.has(key(r, c))) out = Number(v);
      data[r - 1][c - 1] = out; return this;
    }
  });
  return {
    data, reads,
    getDataRange: () => ({ getValues: () => {
      reads.push({ row: 1, col: 1, rows: data.length, cols: Math.max(0, ...data.map(r => r.length)) });
      return data.map(r => r.slice());
    } }),
    getRange: rangeOf,
    appendRow(r) { if (opts.appendThrows) throw new Error('APPEND_FAIL'); data.push(r.slice()); },
    deleteRow(r) { data.splice(r - 1, 1); },
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(0, ...data.map(r => r.length))
  };
}

function freshEnv(userRows, claimsByToken = {}, opts = {}) {
  const sheets = { USERS: makeSheet([USERS_HEADER, ...userRows]), AUDIT_LOG: makeSheet([AUDIT_HEADER]) };
  Object.entries(opts.extraSheets || {}).forEach(([n, rows]) => { sheets[n] = makeSheet(rows); }); // tab data akademik untuk ujian baca sahaja
  const cache = new Map();
  cache.expires = new Map();
  cache.clock = NOW;
  cache.advance = seconds => { cache.clock += seconds; };
  cache.ttls = new Map(); // TTL yang diminta bagi setiap kunci (untuk ujian had kadar)
  const locks = { wait: 0, tries: 0, acquired: 0, release: 0, held: false, tryTimeouts: [], waitTimeouts: [] };
  const metrics = { opens: 0, flushes: 0 };
  const ctx = {
    console: { log() {}, error() {}, warn() {} },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      newBlob: raw => ({ getBytes: () => Array.from(Buffer.from(raw, 'utf8')) }),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_a, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (_d, _tz, fmt) => (fmt.includes('XXX') ? new Date().toISOString().slice(0, 19) + '+08:00' : '20261130000000')
    },
    CacheService: { getScriptCache: () => ({
      put: (k, v, ttl) => { cache.set(k, v); cache.ttls.set(k, ttl); cache.expires.set(k, cache.clock + ttl); },
      get: k => {
        if (cache.expires.has(k) && cache.expires.get(k) <= cache.clock) { cache.delete(k); cache.expires.delete(k); }
        return cache.get(k) ?? null;
      },
      remove: k => { cache.delete(k); cache.expires.delete(k); }
    }) },
    LockService: { getScriptLock: () => ({
      waitLock(ms) {
        locks.wait++; locks.waitTimeouts.push(ms);
        if (locks.onWait) locks.onWait();
        locks.acquired++; locks.held = true;
      },
      tryLock(ms) {
        locks.tries++; locks.tryTimeouts.push(ms);
        if (locks.onTry) locks.onTry();
        if (locks.tryResult === false) return false;
        locks.acquired++; locks.held = true; return true;
      },
      releaseLock() { locks.release++; locks.held = false; }
    }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (opts.props && Object.prototype.hasOwnProperty.call(opts.props, k) ? opts.props[k] : 'TEST_ID') }) },
    SpreadsheetApp: { openById: () => { metrics.opens++; return { getSheetByName: n => sheets[n] || null }; }, flush: () => { metrics.flushes++; } },
    UrlFetchApp: { fetch: url => {
      const tok = decodeURIComponent(url.split('id_token=')[1]);
      const c = claimsByToken[tok];
      return { getResponseCode: () => (c ? 200 : 400), getContentText: () => JSON.stringify(c || { error: 'invalid_token' }) };
    } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType() { return { getContent: () => s }; } }) }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(CODE_PATH, 'utf8'), ctx);
  if (opts.auditThrows) sheets.AUDIT_LOG.appendRow = () => { throw new Error('AUDIT_FAIL'); };
  return { ctx, sheets, cache, locks, metrics };
}

const tok = n => (n + '.').padEnd(150, 'x');
const claimsFor = (email, sub, o = {}) => Object.assign({ aud: CLIENT_ID, iss: 'https://accounts.google.com', sub, email,
  email_verified: 'true', exp: String(NOW + 3600), name: 'X' }, o);
const userRow = (o = {}) => {
  const u = Object.assign({ user_id: 'USR-000010', google_subject_id: '', email: 'cikgu@gmail.com', display_name: 'Cikgu A',
    role_code: 'TEACHER', status: 'ACTIVE', created_by: 'T', created_at: 'x', updated_by: 'T', updated_at: 'x' }, o);
  return USERS_HEADER.map(h => u[h]);
};
const post = (ctx, body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

const results = [];
function t(name, fn) { try { fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name + '  → ' + e.message]); } }
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' dapat ' + JSON.stringify(a) + ' jangka ' + JSON.stringify(b)); };
function finish() {
  const f = results.filter(r => r[0] === 'FAIL');
  results.forEach(r => console.log(r[0] + '  ' + r[1]));
  console.log(`\n${results.length - f.length} PASS, ${f.length} FAIL`);
  process.exit(f.length ? 1 : 0);
}

module.exports = { CLIENT_ID, NOW, USERS_HEADER, AUDIT_HEADER, makeSheet, freshEnv, tok, claimsFor, userRow, post, t, eq, finish };

