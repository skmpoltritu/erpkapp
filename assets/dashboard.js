/* eRPK: Marks Dashboard (BACA SAHAJA).
 *
 * Keselamatan:
 *   - Skrin ini hanyalah antara muka. Semakan sesi, peranan dan validasi dibuat semula di server (catalog.get, grid.get).
 *   - Hanya dua panggilan: catalog.get dan grid.get. Tiada tulis markah, tiada simpan, tiada audit palsu.
 *   - Tiada innerHTML/eval: semua data dipaparkan dengan textContent / atribut sahaja. Tiada skrip inline (kecuali latar WebGL berhash).
 *   - Token hanya melalui ERPK_SESSION.callApi (guard.js) ke URL GAS yang dikunci. Tidak dilog.
 *   - No. KP pelajar TIDAK pernah diterima oleh halaman ini (server tidak menghantarnya).
 *   - Nama kelas CSS hanya daripada senarai putih tetap (bukan daripada data), supaya data tidak boleh mengubah gaya.
 *   - Tiada nama jenis penilaian dicipta di sini: hanya kod jenis (KT, KK, ...) daripada data. Peraturan KA/PA/Akhir
 *     belum disahkan penyelaras, jadi TIDAK dikira dan TIDAK dipaparkan.
 */
(function () {
  'use strict';

  var TYPE_ORDER = ['KT', 'KZ', 'UT', 'LT', 'KK', 'PR'];
  var GROUP_LABEL = { CORE_ABILITIES: 'Core Abilities', TVET: 'Modul Penyedia TVET', MODUL_TERAS: 'Modul Teras' };
  var CLASS_STATUS = { ACTIVE: 'aktif', ARCHIVED: 'arkib' };
  var ENR_LABEL = { ACTIVE: 'Aktif', COMPLETED: 'Tamat', WITHDRAWN: 'Tarik diri' };
  var RPK_LABEL = { DRAFT: 'DRAFT', READY_FOR_REVIEW: 'SEDIA', FINAL: 'FINAL' };
  var COUNTED = { ACTIVE: true, COMPLETED: true }; /* WITHDRAWN dipaparkan tetapi tidak dikira dalam ringkasan */
  var MSG = {
    SESSION_INVALID: 'Sesi tamat. Sila log masuk semula.',
    FORBIDDEN: 'Akses tidak dibenarkan.',
    RATE_LIMITED: 'Terlalu banyak permintaan. Cuba sebentar lagi.',
    NETWORK: 'Tiada sambungan ke pelayan. Cuba lagi.',
    NOT_FOUND: 'Kelas atau unit tidak dijumpai.',
    BAD_REQUEST: 'Permintaan tidak sah.',
    SERVER_ERROR: 'Ralat pelayan. Cuba lagi.'
  };

  var S = { classes: [], units: [], clsId: null, group: null, unitCode: null, type: 'ALL', grid: null, sel: null, seq: 0, started: false };
  var rowRefs = {};
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function str(v) { return typeof v === 'string' ? v : (v === null || v === undefined ? '' : String(v)); }
  function fmtNum(x) { return String(Math.round(x * 100) / 100); }
  function errText(res) { return (res && has(MSG, res.code) && MSG[res.code]) || MSG.SERVER_ERROR; }
  function fmtTime(s) {
    if (!s) return 'belum ada markah';
    var d = new Date(s);
    if (isNaN(d.getTime())) return str(s).slice(0, 40);
    try {
      return new Intl.DateTimeFormat('ms-MY', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }).format(d);
    } catch (e) { return str(s).slice(0, 40); }
  }

  /* ───── API ───── */
  function api(payload) {
    var Ses = window.ERPK_SESSION;
    var tok = Ses && Ses.token();
    if (!tok) { if (Ses) Ses.logout(); return Promise.resolve({ ok: false, code: 'SESSION_INVALID' }); }
    payload.sessionToken = tok;
    return Ses.callApi(payload).then(function (res) {
      if (res && res.code === 'SESSION_INVALID') Ses.logout(); /* sesi tamat/ditarik: kembali ke log masuk */
      return res || { ok: false, code: 'SERVER_ERROR' };
    });
  }

  /* ───── Mesej ───── */
  function setMsg(text, isErr) {
    var m = $('msg');
    m.textContent = text; m.hidden = false;
    m.className = 'notice' + (isErr ? ' err' : '');
  }
  function clearMsg() { var m = $('msg'); m.hidden = true; m.textContent = ''; }

  /* ───── Pilihan semasa ───── */
  function curClass() { return S.classes.filter(function (c) { return c.classId === S.clsId; })[0] || null; }
  function groupsPresent() {
    var seen = {}, out = [];
    S.units.forEach(function (u) { if (!seen[u.group]) { seen[u.group] = true; out.push(u.group); } });
    return out;
  }
  function unitsOfGroup(g) { return S.units.filter(function (u) { return u.group === g; }); }
  function curUnit() { return S.units.filter(function (u) { return u.group === S.group && u.code === S.unitCode; })[0] || null; }

  function chip(label, pressed, onclick, title) {
    var b = el('button', 'chip', label); b.type = 'button';
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    if (title) b.title = title;
    b.addEventListener('click', onclick);
    return b;
  }

  function renderSelectors() {
    var cc = $('clsChips'); cc.textContent = '';
    S.classes.forEach(function (c) {
      var lab = c.code + (c.status !== 'ACTIVE' ? ' · ' + (CLASS_STATUS[c.status] || c.status.toLowerCase()) : '');
      cc.appendChild(chip(lab, c.classId === S.clsId, function () {
        if (S.clsId === c.classId) return;
        S.clsId = c.classId; S.sel = null; renderSelectors(); loadGrid();
      }, c.name + ' · ' + c.intake + ' · ' + c.year));
    });
    var gc = $('grpChips'); gc.textContent = '';
    groupsPresent().forEach(function (g) {
      gc.appendChild(chip(GROUP_LABEL[g] || g, g === S.group, function () {
        if (S.group === g) return;
        S.group = g; S.unitCode = unitsOfGroup(g)[0].code; S.type = 'ALL'; S.sel = null; renderSelectors(); loadGrid();
      }));
    });
    var uc = $('unitChips'); uc.textContent = '';
    unitsOfGroup(S.group).forEach(function (u) {
      uc.appendChild(chip(u.code, u.code === S.unitCode, function () {
        if (S.unitCode === u.code) return;
        S.unitCode = u.code; S.type = 'ALL'; S.sel = null; renderSelectors(); loadGrid();
      }, u.name));
    });
  }

  /* ───── Item ───── */
  function typeRank(t) { var i = TYPE_ORDER.indexOf(t); return i < 0 ? TYPE_ORDER.length : i; }
  function sortedItems(items) {
    return items.map(function (it, i) { return { it: it, i: i }; }).sort(function (a, b) {
      var d = typeRank(a.it.type) - typeRank(b.it.type);
      if (d) return d;
      if (a.it.type !== b.it.type) return a.it.type < b.it.type ? -1 : 1;
      return a.i - b.i;
    }).map(function (x) { return x.it; });
  }
  function itemLabel(it) { return it.label || (it.type + ' ' + it.no); }

  function renderTypeChips() {
    var tc = $('typeChips'); tc.textContent = '';
    if (!S.grid) return;
    var counts = {}, order = [];
    sortedItems(S.grid.items).forEach(function (it) { if (!has(counts, it.type)) { counts[it.type] = 0; order.push(it.type); } counts[it.type]++; });
    tc.appendChild(chip('Semua', S.type === 'ALL', function () { S.type = 'ALL'; renderTypeChips(); rebuildGrid(); }));
    order.forEach(function (t) {
      tc.appendChild(chip(t + ' (' + counts[t] + ')', S.type === t, function () { S.type = t; renderTypeChips(); rebuildGrid(); }));
    });
  }

  /* ───── Sel ───── */
  /* Hasil: {state: 'blank'|'ok'|'bad', text, kk: 'D'|'B'|'', n, t, raw} */
  function cellOf(item, m) {
    if (!m) return { state: 'blank' };
    var isStatus = item.valueType === 'STATUS';
    var hasScore = m.s !== null && m.s !== undefined, hasK = !!m.k;
    var out = { state: 'ok', n: m.n || 1, t: m.t || 1 };
    if (m.bad) { out.state = 'bad'; out.raw = hasScore ? fmtNum(m.s) : (hasK ? str(m.k) : ''); return out; }
    if (isStatus) {
      if (hasScore) { out.state = 'bad'; out.raw = fmtNum(m.s); return out; }
      if (!hasK) return { state: 'blank' };
      out.kk = m.k === 'TELAH_DINILAI' ? 'D' : 'B';
      return out;
    }
    if (hasK) { out.state = 'bad'; out.raw = str(m.k); return out; }
    if (!hasScore) return { state: 'blank' };
    out.text = fmtNum(m.s);
    return out;
  }
  function counted(st) { return has(COUNTED, st.status); }

  function stats(g) {
    var st = { cells: 0, ok: 0, bad: 0, blank: 0, kkTotal: 0, kkDone: 0, rpk: { DRAFT: 0, READY_FOR_REVIEW: 0, FINAL: 0, none: 0, other: 0 }, perItem: {}, perStudent: {}, redo: {} };
    g.items.forEach(function (it) { st.perItem[it.id] = 0; });
    g.students.forEach(function (s) {
      var f = 0, redo = 0, mm = g.marks[s.enrolmentId] || {};
      g.items.forEach(function (it) {
        var c = cellOf(it, has(mm, it.id) ? mm[it.id] : null);
        if (c.state === 'ok' && c.n >= 2) redo++;
        if (c.state === 'ok') { f++; st.perItem[it.id]++; }
        if (c.state === 'bad') st.bad++; /* ralat data dikira untuk SEMUA pelajar: ia kelihatan dalam grid */
        if (!counted(s)) return;
        st.cells++;
        if (c.state === 'ok') st.ok++; else if (c.state !== 'bad') st.blank++;
        if (it.valueType === 'STATUS') { st.kkTotal++; if (c.state === 'ok' && c.kk === 'D') st.kkDone++; }
      });
      st.perStudent[s.enrolmentId] = f; st.redo[s.enrolmentId] = redo;
      if (counted(s)) {
        var r = has(g.rpk, s.enrolmentId) ? g.rpk[s.enrolmentId].status : '';
        if (!r) st.rpk.none++; else if (has(RPK_LABEL, r)) st.rpk[r]++; else st.rpk.other++;
      }
    });
    return st;
  }

  /* ───── Pemaparan ───── */
  function rpkPill(g, enr, status) {
    if (status === 'WITHDRAWN') return el('span', 'pill NONE', 'Tarik diri');
    var r = has(g.rpk, enr) ? g.rpk[enr].status : '';
    if (!r) return el('span', 'pill NONE', 'Tiada RPK');
    var p = el('span', has(RPK_LABEL, r) ? 'pill ' + r : 'pill NONE', RPK_LABEL[r] || r.slice(0, 20));
    if (g.rpk[enr].locked) p.title = 'Dikunci';
    return p;
  }

  function rebuildGrid() {
    var g = S.grid, grid = $('grid'); rowRefs = {};
    grid.textContent = '';
    if (!g) return;
    var active = g.cls.status === 'ACTIVE';
    var shown = sortedItems(g.items).filter(function (it) { return S.type === 'ALL' || it.type === S.type; });
    var st = g.__st;
    grid.style.setProperty('--cols', '230px ' + shown.map(function () { return '64px'; }).join(' '));
    grid.style.minWidth = (230 + shown.length * 64) + 'px';

    var groups = [];
    shown.forEach(function (c) { var q = groups[groups.length - 1]; if (q && q.type === c.type) q.span++; else groups.push({ type: c.type, span: 1 }); });
    var head = el('div', 'ghead'); head.appendChild(el('div', 'gcorner', 'Pelajar'));
    groups.forEach(function (q) {
      var gg = el('div', 'gg' + (q.type === 'KK' ? ' kk' : ''), q.type);
      gg.style.gridColumn = 'span ' + q.span; gg.title = q.type;
      head.appendChild(gg);
    });
    shown.forEach(function (c) {
      var gc = el('div', 'gc', itemLabel(c));
      gc.title = itemLabel(c) + (c.max > 0 ? ' · markah penuh ' + c.max : '') + (c.required ? ' · wajib' : '');
      head.appendChild(gc);
    });
    grid.appendChild(head);

    if (!g.students.length) { grid.appendChild(el('div', 'help', 'Tiada pelajar didaftarkan dalam kelas ini.')); return; }
    if (!shown.length) { grid.appendChild(el('div', 'help', 'Tiada item penilaian dikonfigurasi untuk unit ini.')); return; }

    g.students.forEach(function (s) {
      var wd = !counted(s);
      var mm = g.marks[s.enrolmentId] || {};
      var row = el('div', 'grow' + (wd ? ' wd' : '') + (S.sel === s.enrolmentId ? ' sel' : ''));
      var nameBtn = el('button', null, s.name || '(tiada nama)'); nameBtn.type = 'button';
      nameBtn.title = s.matrix ? s.name + ' · ' + s.matrix : s.name;
      nameBtn.addEventListener('click', function () { selectStudent(s.enrolmentId); });
      var prog = el('span', 'prog', st.perStudent[s.enrolmentId] + '/' + g.items.length);
      prog.title = 'Item terisi dalam unit ini';
      var meta = el('div', 'meta'); meta.appendChild(rpkPill(g, s.enrolmentId, s.status)); meta.appendChild(prog);
      var sname = el('div', 'sname'); sname.appendChild(nameBtn); sname.appendChild(meta);
      row.appendChild(sname);
      shown.forEach(function (it) {
        var c = cellOf(it, has(mm, it.id) ? mm[it.id] : null);
        var wrap = el('div', 'cell');
        var v = el('div', 'val');
        var name = (s.name || '') + ' · ' + itemLabel(it);
        if (c.state === 'blank') {
          v.classList.add(active && !wd ? 'blank' : 'empty');
          if (!(active && !wd)) v.textContent = '–';
          v.setAttribute('aria-label', name + ': belum diisi');
        } else if (c.state === 'bad') {
          v.classList.add('bad'); v.textContent = 'Ralat';
          v.title = 'Data tidak sah dalam eRPK_DATA' + (c.raw ? ': ' + c.raw.slice(0, 40) : '');
          v.setAttribute('aria-label', name + ': data tidak sah');
        } else if (c.kk) {
          v.classList.add(c.kk); v.textContent = c.kk === 'D' ? 'Dinilai' : 'Belum';
          v.setAttribute('aria-label', name + ': ' + (c.kk === 'D' ? 'dinilai' : 'belum dinilai'));
        } else {
          v.textContent = c.text;
          v.setAttribute('aria-label', name + ': ' + c.text);
        }
        if (c.state === 'ok' && c.n >= 2) {
          var r2 = el('i', 'r2', 'R2');
          r2.title = 'Attempt ' + c.n + ' aktif (daripada ' + c.t + ' percubaan)';
          wrap.appendChild(r2);
        }
        wrap.appendChild(v);
        row.appendChild(wrap);
      });
      rowRefs[s.enrolmentId] = row;
      grid.appendChild(row);
    });
  }

  function selectStudent(enr) {
    if (S.sel && rowRefs[S.sel]) rowRefs[S.sel].classList.remove('sel');
    S.sel = S.sel === enr ? null : enr;
    if (S.sel && rowRefs[S.sel]) rowRefs[S.sel].classList.add('sel');
    renderLife();
  }

  function renderTiles() {
    var g = S.grid, st = g.__st;
    var pct = st.cells ? Math.round(st.ok * 100 / st.cells) : 0;
    $('tPct').textContent = pct + '%';
    $('tBar').style.width = pct + '%';
    $('tFilled').textContent = st.ok + ' / ' + st.cells + ' sel terisi';
    $('tBlank').textContent = String(st.blank);
    var te = $('tErr'); te.textContent = String(st.bad); te.className = 'num' + (st.bad ? ' err' : '');
    $('tKK').textContent = st.kkTotal ? st.kkDone + ' / ' + st.kkTotal : '—';
    var r = $('tStatus'); r.textContent = '';
    if (!(st.rpk.DRAFT + st.rpk.READY_FOR_REVIEW + st.rpk.FINAL + st.rpk.other)) {
      r.appendChild(el('div', null, 'Belum ada rekod RPK'));
    } else {
      ['DRAFT', 'READY_FOR_REVIEW', 'FINAL'].forEach(function (k) { r.appendChild(el('div', null, RPK_LABEL[k] + ': ' + st.rpk[k])); });
      if (st.rpk.none) r.appendChild(el('div', null, 'Tiada RPK: ' + st.rpk.none));
      if (st.rpk.other) r.appendChild(el('div', null, 'Lain-lain: ' + st.rpk.other));
    }
    $('tUpd').textContent = fmtTime(g.updatedAt);
  }

  function renderItems() {
    var g = S.grid, st = g.__st, list = $('paperList'); list.textContent = '';
    var n = g.students.filter(counted).length;
    $('pNote').textContent = g.items.length + ' item · ' + n + ' pelajar dikira';
    sortedItems(g.items).forEach(function (it) {
      var row = el('div', 'pitem');
      row.appendChild(el('span', 'k', it.type));
      row.appendChild(el('span', 't', itemLabel(it) + (it.valueType === 'STATUS' ? ' · status sahaja' : '')));
      var info = (it.max > 0 ? 'penuh ' + it.max + ' · ' : '') + (it.required ? 'wajib · ' : '') + st.perItem[it.id] + '/' + g.students.length;
      row.appendChild(el('span', 'o', info));
      list.appendChild(row);
    });
  }

  function renderLife() {
    var p = $('lifePanel'); p.textContent = '';
    p.appendChild(el('h2', null, 'Pelajar dipilih'));
    var g = S.grid;
    var s = g && S.sel ? g.students.filter(function (x) { return x.enrolmentId === S.sel; })[0] : null;
    if (!s) { p.appendChild(el('div', 'small muted', 'Klik nama pelajar dalam grid untuk lihat ringkasan.')); return; }
    var st = g.__st, dl = el('dl', 'kv');
    function kv(k, v) { dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', null, v)); }
    kv('Nama', s.name || '—');
    kv('No. matriks', s.matrix || '—');
    kv('Pendaftaran', ENR_LABEL[s.status] || s.status || '—');
    var r = has(g.rpk, s.enrolmentId) ? g.rpk[s.enrolmentId] : null;
    kv('Status RPK', r && r.status ? (RPK_LABEL[r.status] || r.status.slice(0, 20)) + (r.locked ? ' (dikunci)' : '') : 'Belum ada rekod RPK');
    kv('Item terisi (unit ini)', st.perStudent[s.enrolmentId] + ' / ' + g.items.length);
    kv('Penilaian semula (R2)', String(st.redo[s.enrolmentId]));
    p.appendChild(dl);
    p.appendChild(el('div', 'small muted', 'KA, PA dan Akhir belum dipaparkan: peraturan pengiraan belum disahkan penyelaras.'));
  }

  function renderAll() {
    var g = S.grid, c = g.cls, u = g.unit;
    g.__st = stats(g);
    $('gTitle').textContent = 'Kelas ' + c.code + ' · ' + u.code + (u.name ? ' · ' + u.name : '');
    $('gSummary').textContent = g.students.length + ' pelajar · ' + g.items.length + ' item · Kemas kini terakhir: ' + fmtTime(g.updatedAt);
    var arch = $('archNote');
    if (c.status === 'ACTIVE') { arch.hidden = true; arch.textContent = ''; }
    else {
      arch.hidden = false;
      arch.textContent = c.status === 'ARCHIVED'
        ? 'Kelas ini diarkibkan (batch telah tamat). Rujukan sahaja. Hanya markah yang telah dimigrasi ke eRPK dipaparkan; sel lain kosong.'
        : 'Kelas ini bukan aktif. Paparan rujukan sahaja.';
    }
    renderTypeChips(); renderTiles(); rebuildGrid(); renderItems(); renderLife();
  }

  function clearView() {
    S.grid = null; rowRefs = {};
    $('grid').textContent = ''; $('typeChips').textContent = '';
    $('paperList').textContent = ''; $('pNote').textContent = '';
    ['tPct', 'tBlank', 'tErr', 'tKK', 'tUpd'].forEach(function (id) { $(id).textContent = '—'; });
    $('tBar').style.width = '0%'; $('tFilled').textContent = ''; $('tStatus').textContent = '';
    $('gSummary').textContent = ''; $('archNote').hidden = true;
    renderLife();
  }

  /* ───── Muat data ───── */
  function validCatalog(res) {
    return res && res.ok === true && Array.isArray(res.classes) && Array.isArray(res.units) &&
      res.classes.every(function (c) { return c && typeof c.classId === 'string' && typeof c.code === 'string' && typeof c.status === 'string'; }) &&
      res.units.every(function (u) { return u && typeof u.group === 'string' && typeof u.code === 'string'; });
  }
  function validGrid(res, cls, unit) {
    return res && res.ok === true && res.cls && res.unit && res.cls.classId === cls.classId && res.unit.code === unit.code &&
      Array.isArray(res.items) && Array.isArray(res.students) && res.marks && typeof res.marks === 'object' && res.rpk && typeof res.rpk === 'object';
  }

  function loadGrid() {
    var cls = curClass(), unit = curUnit();
    if (!cls || !unit) { clearView(); setMsg('Pilih kelas dan unit.', false); return; }
    var my = ++S.seq;
    clearView(); S.sel = null; renderLife();
    $('gTitle').textContent = 'Kelas ' + cls.code + ' · ' + unit.code;
    setMsg('Memuatkan markah…', false);
    api({ action: 'grid.get', classId: cls.classId, unitCode: unit.code }).then(function (res) {
      if (my !== S.seq) return; /* pilihan sudah bertukar: abaikan jawapan lama */
      if (!validGrid(res, cls, unit)) { clearView(); setMsg(res && res.ok ? MSG.SERVER_ERROR : errText(res), true); return; }
      S.grid = res; clearMsg(); renderAll();
    });
  }

  function init() {
    if (S.started) return; S.started = true;
    setMsg('Memuatkan senarai kelas dan unit…', false);
    api({ action: 'catalog.get' }).then(function (res) {
      if (!validCatalog(res)) { setMsg(res && res.ok ? MSG.SERVER_ERROR : errText(res), true); return; }
      S.classes = res.classes; S.units = res.units;
      if (!S.classes.length || !S.units.length) { setMsg('Tiada kelas atau unit dalam eRPK_DATA.', true); return; }
      var def = S.classes.filter(function (c) { return c.status === 'ACTIVE'; })[0] || S.classes[0];
      S.clsId = def.classId;
      var gs = groupsPresent();
      S.group = gs.indexOf('MODUL_TERAS') >= 0 ? 'MODUL_TERAS' : gs[0];
      S.unitCode = unitsOfGroup(S.group)[0].code;
      renderSelectors(); loadGrid();
    });
  }

  /* ───── Animasi latar + jam (UI sahaja) ───── */
  var animOn = true; try { animOn = localStorage.getItem('erpk_anim') !== '0'; } catch (e) {}
  function applyAnim() { $('animBtn').setAttribute('aria-pressed', animOn ? 'true' : 'false'); if (window.erpkBg) window.erpkBg.setAnimated(animOn); }
  $('animBtn').addEventListener('click', function () { animOn = !animOn; try { localStorage.setItem('erpk_anim', animOn ? '1' : '0'); } catch (e) {} applyAnim(); });
  function updateClock() { try { $('clock').textContent = new Intl.DateTimeFormat('ms-MY', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()); } catch (e) {} }
  updateClock(); setInterval(updateClock, 15000);
  applyAnim();
  clearView();

  document.addEventListener('erpk:ready', init);
  if (window.ERPK_SESSION && window.ERPK_SESSION.user()) init();
})();
