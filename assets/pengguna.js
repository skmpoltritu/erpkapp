/* eRPK: skrin Urus Pengguna (SUPERADMIN sahaja).
 *
 * Keselamatan:
 *   - Skrin ini hanyalah antara muka. SETIAP panggilan users.* disemak semula di server (peranan SUPERADMIN,
 *     sesi, validasi, invarian, audit). Menyembunyikan butang BUKAN kawalan keselamatan.
 *   - Bukan SUPERADMIN: tiada panggilan API dibuat; paparan "Akses terhad" sahaja.
 *   - Tiada innerHTML/eval: semua data dipaparkan dengan textContent. Tiada skrip inline (CSP tanpa 'unsafe-inline' untuk skrip).
 *   - Token hanya melalui ERPK_SESSION.callApi (guard.js) ke URL GAS yang dikunci. Tidak dilog.
 *   - Selepas SETIAP tindakan (berjaya atau gagal) senarai dimuat semula daripada server: pelayan ialah sumber kebenaran.
 */
(function () {
  'use strict';

  var ROLE_LABEL = { TEACHER: 'Cikgu', ADMIN: 'Admin', SUPERADMIN: 'Superadmin' };
  var ROLES = ['TEACHER', 'ADMIN', 'SUPERADMIN'];
  var NAME_MAX = 80;
  /* Peraturan ini mencerminkan server (Code.gs). Server tetap menyemak semula. */
  var EMAIL_RE = /^[a-z0-9][a-z0-9._%+\-]{0,63}@[a-z0-9](?:[a-z0-9.\-]{0,251}[a-z0-9])?\.[a-z]{2,24}$/;

  var state = { me: null, users: [], busy: false, started: false };
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  /* ───── Peraturan input (cermin server) ───── */
  function cleanName(v) {
    if (typeof v !== 'string') return null;
    var s = v.replace(/\s+/g, ' ').trim();
    if (!s || s.length > NAME_MAX) return null;
    if (/[\u0000-\u001F\u007F<>]/.test(s)) return null;
    if (/^[=+\-@]/.test(s)) return null;
    return s;
  }
  function cleanEmail(v) {
    var s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (!s || s.length > 254 || !EMAIL_RE.test(s) || /\.\./.test(s)) return null;
    return s;
  }

  /* ───── Mesej ───── */
  var MSG = {
    EMAIL_EXISTS: 'E-mel ini sudah berdaftar.',
    SELF_CHANGE: 'Anda tidak boleh menukar peranan atau menyahaktifkan akaun sendiri.',
    LAST_SUPERADMIN: 'Mesti ada sekurang-kurangnya seorang Superadmin yang aktif.',
    USER_NOT_FOUND: 'Pengguna tidak dijumpai. Senarai telah dimuat semula.',
    DUPLICATE_USER: 'Data pengguna pendua dalam sheet. Hubungi Admin ITU.',
    FORBIDDEN: 'Akses ditolak. Hanya Superadmin boleh urus pengguna.',
    NETWORK: 'Sambungan terputus. Perubahan mungkin belum direkodkan; semak senarai di bawah.',
    SERVER_ERROR: 'Ralat pelayan. Tiada perubahan dibuat. Sila cuba lagi.'
  };
  var FIELD = { email: 'E-mel tidak sah.', displayName: 'Nama paparan tidak sah (1 hingga 80 aksara; tidak boleh bermula dengan = + - @ atau mengandungi < >).',
    role: 'Peranan tidak sah.', userId: 'ID pengguna tidak sah.', changes: 'Tiada perubahan untuk disimpan.', status: 'Status tidak sah.' };
  function errText(res) {
    if (!res) return MSG.SERVER_ERROR;
    if (res.code === 'VALIDATION') return FIELD[res.field] || 'Input tidak sah.';
    return MSG[res.code] || MSG.SERVER_ERROR;
  }
  function showMsg(kind, text) {
    var m = $('msg'); m.className = 'msg ' + kind; m.textContent = text; m.hidden = false;
  }
  function clearMsg() { var m = $('msg'); m.hidden = true; m.textContent = ''; }
  function setBusy(b) { state.busy = b; document.body.classList.toggle('busy', b); $('app').setAttribute('aria-busy', b ? 'true' : 'false'); }

  /* ───── API ───── */
  function api(payload) {
    var S = window.ERPK_SESSION;
    var tok = S && S.token();
    if (!tok) { if (S) S.logout(); return Promise.resolve({ ok: false, code: 'SESSION_INVALID' }); }
    payload.sessionToken = tok;
    return S.callApi(payload).then(function (res) {
      if (res && res.code === 'SESSION_INVALID') S.logout(); /* sesi tamat/ditarik: kembali ke log masuk */
      if (res && res.code === 'FORBIDDEN') showDenied();
      return res || { ok: false, code: 'SERVER_ERROR' };
    });
  }
  function showDenied() { $('app').hidden = true; $('denied').hidden = false; }

  /* ───── Senarai ───── */
  function loadList() {
    $('loading').hidden = false; $('loading').textContent = 'Memuatkan senarai…'; $('tbl').hidden = true;
    return api({ action: 'users.list' }).then(function (res) {
      if (res && res.ok && Array.isArray(res.users)) {
        state.users = res.users; renderList(); return true;
      }
      $('loading').textContent = errText(res);
      return false;
    });
  }
  function isSelf(u) {
    return !!state.me && typeof state.me.email === 'string' && u.email.toLowerCase() === state.me.email.toLowerCase();
  }
  function renderList() {
    var tb = $('tbody'); tb.textContent = '';
    state.users.forEach(function (u) { tb.appendChild(buildRow(u)); });
    $('count').textContent = '(' + state.users.length + ')';
    $('loading').hidden = true; $('tbl').hidden = false;
  }
  function cell(label, child) {
    var td = el('td'); td.setAttribute('data-label', label);
    if (child) td.appendChild(child);
    return td;
  }
  function buildRow(u) {
    var self = isSelf(u);
    var tr = el('tr');
    tr.appendChild(cell('ID', el('span', 'uid', u.userId)));

    var who = el('div', 'who');
    var nm = el('strong', null, u.displayName || '(tiada nama)');
    if (self) nm.appendChild(el('span', 'me', '(anda)'));
    who.appendChild(nm); who.appendChild(el('small', null, u.email));
    tr.appendChild(cell('Pengguna', who));

    var sel = el('select');
    sel.setAttribute('aria-label', 'Peranan ' + (u.displayName || u.email));
    ROLES.forEach(function (r) { var o = el('option', null, ROLE_LABEL[r]); o.value = r; sel.appendChild(o); });
    sel.value = u.role;
    if (self) { sel.disabled = true; sel.title = 'Anda tidak boleh menukar peranan sendiri'; }
    sel.addEventListener('change', function () {
      var next = sel.value; sel.value = u.role; /* kembalikan paparan sehingga disahkan */
      if (state.busy || next === u.role) return;
      var warn = next === 'SUPERADMIN' ? ' Superadmin boleh urus semua pengguna.' : '';
      openModal({ title: 'Tukar peranan', okText: 'Tukar', trigger: sel,
        body: 'Tukar peranan ' + (u.displayName || u.email) + ' daripada ' + ROLE_LABEL[u.role] + ' kepada ' + ROLE_LABEL[next] + '?' + warn },
        function () { return update(u, { role: next }, 'Peranan dikemas kini.'); });
    });
    tr.appendChild(cell('Peranan', sel));

    var on = u.status === 'ACTIVE';
    tr.appendChild(cell('Status', el('span', 'badge ' + (on ? 'on' : 'off'), on ? 'Aktif' : 'Tidak aktif')));
    tr.appendChild(cell('Log masuk pertama', el('span', null, u.signedInBefore ? 'Sudah' : 'Belum')));

    var acts = el('div', 'acts');
    var rn = el('button', 'btn small', 'Ubah nama'); rn.type = 'button';
    rn.addEventListener('click', function () {
      if (state.busy) return;
      openModal({ title: 'Ubah nama paparan', body: 'Nama untuk ' + u.email, okText: 'Simpan', trigger: rn, input: u.displayName },
        function (val) { return update(u, { displayName: val }, 'Nama dikemas kini.'); });
    });
    acts.appendChild(rn);
    var tg = el('button', 'btn small' + (on ? ' danger' : ''), on ? 'Nyahaktif' : 'Aktifkan'); tg.type = 'button';
    if (self) { tg.disabled = true; tg.title = 'Anda tidak boleh menyahaktifkan akaun sendiri'; }
    tg.addEventListener('click', function () {
      if (state.busy) return;
      var name = u.displayName || u.email;
      openModal({ title: on ? 'Nyahaktifkan pengguna' : 'Aktifkan semula pengguna', okText: on ? 'Nyahaktifkan' : 'Aktifkan', trigger: tg,
        body: on ? name + ' tidak lagi boleh log masuk dan sesi semasanya tamat serta-merta. Rekod dikekalkan.' : name + ' boleh log masuk semula.' },
        function () { return update(u, { status: on ? 'INACTIVE' : 'ACTIVE' }, on ? 'Pengguna dinyahaktifkan.' : 'Pengguna diaktifkan.'); });
    });
    acts.appendChild(tg);
    tr.appendChild(cell('Tindakan', acts));
    return tr;
  }

  /* ───── Tindakan (sentiasa muat semula daripada server selepas itu) ───── */
  function update(u, changes, okText) {
    clearMsg(); setBusy(true);
    var p = { action: 'users.update', userId: u.userId };
    Object.keys(changes).forEach(function (k) { p[k] = changes[k]; });
    return api(p).then(function (res) {
      if (res && res.ok) showMsg('ok', res.changed === false ? 'Tiada perubahan (nilai sama).' : okText);
      else showMsg('err', errText(res));
      return loadList();
    }).then(function () { setBusy(false); });
  }

  function addUser() {
    if (state.busy) return;
    clearMsg(); var err = $('addErr'); err.hidden = true;
    var email = cleanEmail($('fEmail').value), name = cleanName($('fName').value), role = $('fRole').value;
    var bad = !email ? FIELD.email : !name ? FIELD.displayName : ROLES.indexOf(role) < 0 ? FIELD.role : null;
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    setBusy(true);
    api({ action: 'users.create', email: email, displayName: name, role: role }).then(function (res) {
      if (res && res.ok && res.user) {
        $('fEmail').value = ''; $('fName').value = ''; $('fRole').value = 'TEACHER';
        showMsg('ok', 'Pengguna ditambah: ' + res.user.displayName + ' (' + res.user.userId + '). Mereka boleh log masuk dengan akaun Google e-mel itu.');
      } else {
        err.textContent = errText(res); err.hidden = false;
      }
      return loadList();
    }).then(function () { setBusy(false); });
  }

  /* ───── Dialog pengesahan ───── */
  var dlg = { onOk: null, trigger: null, withInput: false };
  function focusables() {
    return Array.prototype.slice.call($('modal').querySelectorAll('button, input')).filter(function (n) { return !n.hidden && !n.disabled; });
  }
  function openModal(opts, onOk) {
    dlg.onOk = onOk; dlg.trigger = opts.trigger || null; dlg.withInput = typeof opts.input === 'string';
    $('mTitle').textContent = opts.title; $('mBody').textContent = opts.body; $('mOk').textContent = opts.okText || 'Sahkan';
    var inp = $('mInput'); inp.hidden = !dlg.withInput; inp.value = dlg.withInput ? opts.input : '';
    $('mErr').hidden = true; $('modal').hidden = false;
    (dlg.withInput ? inp : $('mCancel')).focus();
  }
  function closeModal() {
    $('modal').hidden = true; dlg.onOk = null;
    if (dlg.trigger && dlg.trigger.focus) { try { dlg.trigger.focus(); } catch (e) {} }
  }
  function confirmModal() {
    var fn = dlg.onOk, val;
    if (dlg.withInput) {
      val = cleanName($('mInput').value);
      if (val === null) { $('mErr').textContent = FIELD.displayName; $('mErr').hidden = false; return; }
    }
    closeModal();
    if (fn) fn(val);
  }

  /* ───── Mula ───── */
  function init() {
    if (state.started) return; state.started = true;
    var S = window.ERPK_SESSION; state.me = S && S.user();
    if (!state.me || state.me.role !== 'SUPERADMIN') { showDenied(); return; } /* tiada panggilan API */
    $('app').hidden = false;
    $('btnAdd').addEventListener('click', addUser);
    ['fEmail', 'fName'].forEach(function (id) { $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addUser(); } }); });
    $('btnReload').addEventListener('click', function () { if (!state.busy) { clearMsg(); setBusy(true); loadList().then(function () { setBusy(false); }); } });
    $('mCancel').addEventListener('click', closeModal);
    $('mOk').addEventListener('click', confirmModal);
    $('mInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); confirmModal(); } });
    $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if ($('modal').hidden) return;
      if (e.key === 'Escape') { closeModal(); return; }
      if (e.key === 'Tab') { /* perangkap fokus dalam dialog */
        var f = focusables(); if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    setBusy(true); loadList().then(function () { setBusy(false); });
  }

  document.addEventListener('erpk:ready', init);
  if (window.ERPK_SESSION && window.ERPK_SESSION.user()) init();
})();
