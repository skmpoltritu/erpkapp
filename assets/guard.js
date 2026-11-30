/* eRPK: pengawal sesi untuk dashboard.html
 *
 * Tugas:
 *   1. KUNCI halaman sehingga sesi disahkan oleh API (action "me"). Gagal-tutup: jika tiada sesi,
 *      sesi tamat, atau pelayan tidak dapat dihubungi, kandungan dashboard TIDAK dipaparkan.
 *   2. Tiada/tamat sesi -> ke halaman log masuk. Ralat rangkaian -> kekal terkunci + butang cuba lagi.
 *   3. Paparkan nama dan peranan sebenar + butang Log keluar; untuk SUPERADMIN, pautan ke pengguna.html.
 *   4. Selepas sesi disahkan, hantar peristiwa 'erpk:ready' (halaman seperti pengguna.html menunggunya).
 *
 * Had: ini kawalan antara muka sahaja. Apabila data sebenar disambungkan, SETIAP panggilan API
 * mesti disahkan token oleh GAS. Jangan percaya pengawal di pelayar untuk melindungi data.
 *
 * Keselamatan:
 *   - Token hanya dihantar ke API_URL yang dikunci (mesti https://script.google.com/macros/s/...).
 *   - Token tidak pernah masuk URL, tidak dilog, disimpan dalam sessionStorage sahaja.
 *   - Tiada innerHTML/eval: data pengguna dipaparkan dengan textContent.
 *   - Tidak mahu dipaparkan dalam iframe (anti-clickjacking): kekal terkunci dan tiada panggilan API.
 *   - Alamat peralihan (LOGIN_URL) ialah pemalar, bukan daripada parameter URL (tiada open redirect).
 */
(function () {
  'use strict';

  var CFG = {
    API_URL: 'https://script.google.com/macros/s/AKfycbxvV4Wrl6IAb26OCkKX1qXRju0CQtBhKHvWMqNu0NzbL6kaqohm_rbmrFexHkp8X9A/exec',
    SESSION_KEY: 'erpk_session',
    LOGIN_URL: 'index.html',
    TIMEOUT_MS: 20000
  };
  var API_PREFIX = 'https://script.google.com/macros/s/';
  var ROLE_LABEL = { TEACHER: 'Cikgu', ADMIN: 'Admin', SUPERADMIN: 'Superadmin' };
  var root = document.documentElement;
  var user = null;
  var framed = window.top !== window.self;
  var gate = null, gateMsg = null, gateBtns = null;

  /* ───── Kunci halaman serta-merta (sebelum kandungan dipaparkan) ───── */
  root.classList.add('erpk-locked');
  var st = document.createElement('style');
  st.textContent =
    'html.erpk-locked{background:#070C2B}' +
    'html.erpk-locked body{visibility:hidden}' +
    '#erpk-gate{visibility:visible;position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;' +
    'background:#070C2B;color:#fff;font:500 16px/1.5 "IBM Plex Sans",system-ui,sans-serif;padding:24px}' +
    '#erpk-gate .erpk-box{max-width:420px;text-align:center}' +
    '#erpk-gate .erpk-btns{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:16px}' +
    '#erpk-gate button{min-height:40px;padding:0 18px;border-radius:12px;border:1px solid rgba(255,255,255,.4);' +
    'background:rgba(255,255,255,.08);color:#fff;font:inherit;cursor:pointer}' +
    '.erpk-who{font-size:14px;color:#fff}.erpk-who b{color:#FEED0A;font-weight:700}' +
    '.erpk-demo{font-size:12px;color:rgba(255,255,255,.7)}';
  (document.head || root).appendChild(st);

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  /* ───── Penyimpanan token ───── */
  function getTok() { try { return sessionStorage.getItem(CFG.SESSION_KEY); } catch (e) { return null; } }
  function clearTok() { try { sessionStorage.removeItem(CFG.SESSION_KEY); } catch (e) {} }
  function toLogin() { location.replace(CFG.LOGIN_URL); }

  /* ───── Lapisan paparan "gate" ───── */
  function showGate(text, buttons) {
    onReady(function () {
      if (!gate) {
        gate = el('div'); gate.id = 'erpk-gate'; gate.setAttribute('role', 'alert');
        var box = el('div', 'erpk-box');
        gateMsg = el('p'); gateBtns = el('div', 'erpk-btns');
        box.appendChild(gateMsg); box.appendChild(gateBtns); gate.appendChild(box);
        document.body.appendChild(gate);
      }
      gateMsg.textContent = text;
      gateBtns.textContent = '';
      (buttons || []).forEach(function (b) {
        var btn = el('button', null, b.text); btn.type = 'button';
        btn.addEventListener('click', b.onclick);
        gateBtns.appendChild(btn);
      });
    });
  }
  function hideGate() {
    onReady(function () {
      if (gate && gate.parentNode) gate.parentNode.removeChild(gate);
      gate = null;
      root.classList.remove('erpk-locked');
    });
  }

  /* ───── API (token hanya ke URL yang dikunci) ───── */
  function callApi(payload) {
    if (typeof CFG.API_URL !== 'string' || CFG.API_URL.indexOf(API_PREFIX) !== 0) {
      return Promise.resolve({ ok: false, code: 'NO_API' });
    }
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, CFG.TIMEOUT_MS) : null;
    return fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, /* "simple request": tiada preflight */
      body: JSON.stringify(payload),
      redirect: 'follow',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, code: 'NETWORK' }; })
      .then(function (res) { if (timer) clearTimeout(timer); return res; });
  }

  /* ───── Pengesahan sesi ───── */
  function verify() {
    if (framed) return; /* anti-clickjacking: dalam iframe, kekal terkunci tanpa sebarang panggilan API */
    var tok = getTok();
    if (!tok) { toLogin(); return; }
    root.classList.add('erpk-locked');
    showGate('Mengesahkan sesi…');
    callApi({ action: 'me', sessionToken: tok }).then(function (res) {
      if (res && res.ok === true && res.user && typeof res.user === 'object') {
        user = res.user;
        hideGate();
        onReady(function () {
          mountIdentity();
          /* Halaman yang memerlukan pengguna disahkan (cth. pengguna.html) menunggu peristiwa ini */
          document.dispatchEvent(new CustomEvent('erpk:ready'));
        });
        return;
      }
      if (res && res.code === 'SESSION_INVALID') { clearTok(); toLogin(); return; }
      var msg = (res && res.code === 'NETWORK')
        ? 'Tidak dapat berhubung dengan pelayan. Semak sambungan internet.'
        : 'Ralat pelayan. Sila cuba lagi sebentar atau hubungi Admin ITU.';
      /* Kekal TERKUNCI; token tidak dibuang kerana ini mungkin ralat sementara. */
      showGate(msg, [
        { text: 'Cuba lagi', onclick: verify },
        { text: 'Ke halaman log masuk', onclick: toLogin }
      ]);
    });
  }

  /* ───── Identiti dalam bar atas ───── */
  function mountIdentity() {
    var host = document.querySelector('.top-right');
    if (!host || document.getElementById('erpkWho')) return;
    var who = el('span', 'erpk-who'); who.id = 'erpkWho';
    who.appendChild(document.createTextNode('Selamat datang, '));
    who.appendChild(el('b', null, user.displayName || user.email || ''));
    var role = el('span', 'tag', ROLE_LABEL[user.role] || user.role || '');
    host.insertBefore(role, host.firstChild);
    host.insertBefore(who, host.firstChild);
    var seg = document.getElementById('roleSeg');
    if (seg) host.insertBefore(el('span', 'erpk-demo', 'Paparan demo:'), seg);
    /* Pautan sahaja (UI). Kebenaran sebenar disemak di server pada setiap panggilan users.* */
    if (user.role === 'SUPERADMIN' && !document.querySelector('[data-erpk-no-admin-link]')) {
      var adm = el('a', 'icon-btn', 'Urus pengguna'); adm.id = 'erpkAdminLink';
      adm.setAttribute('href', 'pengguna.html');
      adm.style.display = 'inline-flex'; adm.style.alignItems = 'center'; adm.style.textDecoration = 'none';
      host.appendChild(adm);
    }
    var out = el('button', 'icon-btn', 'Log keluar'); out.id = 'erpkLogout'; out.type = 'button';
    out.addEventListener('click', function () { out.disabled = true; logout(); });
    host.appendChild(out);
  }

  function logout() {
    var tok = getTok();
    clearTok(); /* buang dahulu: pengguna tidak boleh terperangkap jika rangkaian lambat */
    if (!tok) { toLogin(); return; }
    var gone = false;
    function go() { if (!gone) { gone = true; toLogin(); } }
    callApi({ action: 'logout', sessionToken: tok }).then(go);
    setTimeout(go, 3000);
  }

  window.ERPK_SESSION = {
    user: function () { return user; },
    token: getTok,
    callApi: callApi,
    logout: logout
  };

  /* Halaman dipulihkan daripada cache (butang Kembali): sahkan semula, jangan percaya paparan lama. */
  window.addEventListener('pageshow', function (e) { if (e.persisted) verify(); });

  verify();
})();
