// Ujian keselamatan STATIK untuk halaman hadapan. Jalankan: node tests/security.test.js
// Memastikan CSP sepadan dengan skrip inline sebenar (jika skrip diubah tanpa mengemas kini hash, ujian ini GAGAL),
// tiada sink berbahaya, token tidak bocor melalui URL, dan konfigurasi index.html serta guard.js tidak tersasar.
const fs = require('fs'), crypto = require('crypto'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

const pages = { 'index.html': read('index.html'), 'dashboard.html': read('dashboard.html'), 'pengguna.html': read('pengguna.html') };
const guard = read('assets/guard.js');

const sha = t => 'sha256-' + crypto.createHash('sha256').update(t, 'utf8').digest('base64');
const inlineScripts = h => [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const cspOf = h => { const m = h.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g); return m; };
function parseCsp(str) {
  const d = {};
  str.split(';').map(s => s.trim()).filter(Boolean).forEach(s => { const [k, ...v] = s.split(/\s+/); d[k] = v; });
  return d;
}

for (const [name, html] of Object.entries(pages)) {
  const metas = cspOf(html);
  check(name + ': tepat satu meta CSP', metas && metas.length === 1);
  if (!metas || metas.length !== 1) continue;
  const csp = parseCsp(metas[0].match(/content="([^"]*)"/)[1]);

  const cspPos = html.indexOf('Content-Security-Policy');
  const firstScript = html.search(/<script/);
  const firstStyle = html.search(/<style|<link/);
  check(name + ': CSP diletakkan sebelum sebarang <script>/<style>/<link>', cspPos > 0 && cspPos < firstScript && cspPos < firstStyle);

  check(name + ": default-src 'none'", JSON.stringify(csp['default-src']) === '["\'none\'"]');
  check(name + ": object-src 'none'", JSON.stringify(csp['object-src']) === '["\'none\'"]');
  check(name + ": base-uri 'none'", JSON.stringify(csp['base-uri']) === '["\'none\'"]');
  check(name + ": form-action 'none'", JSON.stringify(csp['form-action']) === '["\'none\'"]');

  const ss = csp['script-src'] || [];
  check(name + ": script-src tanpa 'unsafe-inline'/'unsafe-eval'/wildcard/data:/http:",
    !ss.some(t => /unsafe-inline|unsafe-eval|^\*$|^data:|^http:|\*\./.test(t)), ss.join(' '));

  const wantHashes = inlineScripts(html).map(sha).sort();
  const haveHashes = ss.filter(t => /^'sha256-/.test(t)).map(t => t.slice(1, -1)).sort();
  check(name + ': hash CSP sepadan TEPAT dengan skrip inline (' + wantHashes.length + ' skrip)',
    JSON.stringify(wantHashes) === JSON.stringify(haveHashes),
    'dijangka=' + JSON.stringify(wantHashes) + ' ada=' + JSON.stringify(haveHashes));

  const extScripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
  check(name + ': skrip luar hanya fail sendiri atau Google Identity Services',
    extScripts.every(s => /^assets\/[a-z-]+\.js$/.test(s) || s === 'https://accounts.google.com/gsi/client'), extScripts.join(','));

  const cs = (csp['connect-src'] || []).join(' ');
  check(name + ': connect-src hanya GAS (+GIS pada halaman log masuk)',
    /script\.google\.com/.test(cs) && !/\*|http:|'self'/.test(cs), cs);

  const noScripts = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  check(name + ': tiada atribut pengendali peristiwa inline (onclick= dsb.)', !/\son[a-z]+\s*=\s*["']/i.test(noScripts));
  check(name + ': meta referrer = no-referrer', /<meta name="referrer" content="no-referrer">/.test(html));

  const allJs = inlineScripts(html).join('\n');
  const sinks = /\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(|javascript:/;
  check(name + ': tiada sink berbahaya dalam skrip inline', !sinks.test(allJs));
  check(name + ': tiada rahsia (client_secret / GOCSPX-)', !/client_secret|GOCSPX-/i.test(html));
}

/* dashboard: guard dimuatkan paling awal */
{
  const h = pages['dashboard.html'];
  const g = h.indexOf('<script src="assets/guard.js"></script>');
  check('dashboard.html: guard.js dimuatkan dan mendahului skrip inline', g > 0 && g < h.search(/<script>/));
}

/* guard.js */
check('guard.js: tiada sink berbahaya', !/\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(guard));
check('guard.js: tidak membaca location.search/hash (tiada open redirect / token dalam URL)', !/location\.(search|hash|href\s*=)/.test(guard));
check('guard.js: peralihan hanya ke LOGIN_URL pemalar', (guard.match(/location\.replace\(([^)]*)\)/g) || []).every(x => x === 'location.replace(CFG.LOGIN_URL)'));
check('guard.js: token tidak di-console.log', !/console\.\w+\([^)]*(tok|token|sessionToken)/i.test(guard));
check('guard.js: credentials omit + referrerPolicy no-referrer', /credentials:\s*'omit'/.test(guard) && /referrerPolicy:\s*'no-referrer'/.test(guard));
check('guard.js: anti-clickjacking (window.top !== window.self)', /window\.top\s*!==\s*window\.self/.test(guard));
check('guard.js: sessionStorage sahaja (bukan localStorage/cookie)', !/localStorage|document\.cookie/.test(guard));

/* Konfigurasi konsisten antara index.html dan guard.js */
{
  const idx = pages['index.html'];
  const a = (idx.match(/API_URL:\s*'([^']*)'/) || [])[1];
  const b = (guard.match(/API_URL:\s*'([^']*)'/) || [])[1];
  check('API_URL index.html == guard.js (tiada tersasar)', !!a && a === b, a + ' vs ' + b);
  check('API_URL ialah https://script.google.com/macros/s/.../exec', /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(a || ''));
  const ka = (idx.match(/SESSION_KEY:\s*'([^']*)'/) || [])[1];
  const kb = (guard.match(/SESSION_KEY:\s*'([^']*)'/) || [])[1];
  check('SESSION_KEY index.html == guard.js', !!ka && ka === kb);
  check('index.html: mesej RATE_LIMITED ada untuk had kadar log masuk', /RATE_LIMITED:\s*'[^']+'/.test(idx));
  check("index.html: peralihan selepas log masuk ialah pemalar 'dashboard.html'",
    (idx.match(/location\.replace\(([^)]*)\)/g) || []).length === 2 &&
    (idx.match(/location\.replace\(([^)]*)\)/g) || []).every(x => x === "location.replace('dashboard.html')"));
}

/* pengguna.html (urus pengguna: SUPERADMIN sahaja; semakan sebenar di server) */
{
  const h = pages['pengguna.html'], js = read('assets/pengguna.js'), css = read('assets/pengguna.css');
  const csp = parseCsp(h.match(/Content-Security-Policy" content="([^"]*)"/)[1]);
  check("pengguna.html: script-src hanya 'self' (tiada skrip inline, tiada hash)", JSON.stringify(csp['script-src']) === '["\'self\'"]', JSON.stringify(csp['script-src']));
  check('pengguna.html: tiada <script> inline langsung', inlineScripts(h).length === 0 && !/<script(?![^>]*\ssrc=)/.test(h));
  const g = h.indexOf('<script src="assets/guard.js"></script>'), pj = h.indexOf('<script src="assets/pengguna.js"></script>');
  check('pengguna.html: guard.js dimuatkan dalam <head>, mendahului pengguna.js', g > 0 && pj > g && g < h.indexOf('</head>'));
  check('pengguna.html: guard tidak menambah pautan "Urus pengguna" pada halaman ini sendiri', /<body data-erpk-no-admin-link>/.test(h));
  check('pengguna.html: tiada <form> dan tiada atribut style= inline', !/<form[\s>]/i.test(h) && !/\sstyle\s*=/i.test(h));
  check("pengguna.html: connect-src tiada 'self' / wildcard, tiada font-src (fon sistem sahaja)", !/'self'|\*/.test((csp['connect-src'] || []).join(' ')) && !csp['font-src']);
  check('pengguna.js: tiada sink berbahaya (innerHTML/eval/document.write)', !/\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(js));
  check('pengguna.js: tiada fetch/XHR/beacon sendiri; semua panggilan melalui ERPK_SESSION.callApi', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(js) && /ERPK_SESSION/.test(js) && /callApi/.test(js));
  check('pengguna.js: tiada localStorage/cookie/console/location (token tidak bocor)', !/localStorage|sessionStorage|document\.cookie|console\.|location\./.test(js));
  const ini = js.slice(js.indexOf('function init()'));
  check("pengguna.js: bukan SUPERADMIN -> paparan ditolak SEBELUM sebarang loadList()", ini.indexOf("role !== 'SUPERADMIN'") > 0 && ini.indexOf("showDenied(); return;") > 0 && ini.indexOf("showDenied(); return;") < ini.indexOf('loadList()'));
  check('pengguna.js: senarai dimuat semula daripada server selepas tindakan (update dan tambah)', (js.match(/loadList\(\)/g) || []).length >= 4);
  check('guard.js: pautan Urus pengguna hanya SUPERADMIN, href pemalar pengguna.html', /user\.role === 'SUPERADMIN'/.test(guard) && /setAttribute\('href', 'pengguna\.html'\)/.test(guard));
  check('pengguna.css: tiada @import / url() luaran / expression()', !/@import|url\(\s*["']?https?:|expression\s*\(/i.test(css));
}

/* dashboard.html + dashboard.js (paparan + key in markah item; penulisan hanya marks.set dan hanya jika server membuka pintu) */
{
  const h = pages['dashboard.html'], js = read('assets/dashboard.js');
  const csp = parseCsp(h.match(/Content-Security-Policy" content="([^"]*)"/)[1]);
  const inl = inlineScripts(h);
  check("dashboard.html: hanya SATU skrip inline (latar WebGL) dan script-src = 'self' + hash tepat skrip itu (tiada hash baki)",
    inl.length === 1 && JSON.stringify(csp['script-src']) === JSON.stringify(["'self'", "'" + sha(inl[0]) + "'"]), JSON.stringify(csp['script-src']));
  const ext = [...h.matchAll(/<script\s+src="([^"]*)"/g)].map(m => m[1]);
  check('dashboard.html: skrip luaran hanya assets/guard.js kemudian assets/dashboard.js (urutan tetap)', JSON.stringify(ext) === JSON.stringify(['assets/guard.js', 'assets/dashboard.js']), JSON.stringify(ext));
  check('dashboard.html: tiada baki pratonton/demo (PRATONTON, data rekaan, roleSeg, Cikgu A, simulasi, saveBtn lama)', !/Pratonton|PRATONTON|rekaan|roleSeg|Cikgu A|Guru A|simulasi|saveBtn/i.test(h.replace(/<script>[\s\S]*?<\/script>/g, '') + js));
  check('dashboard.html: tiada <form>, <input>, <textarea> statik (input sel dicipta oleh skrip melalui DOM, bukan HTML)', !/<form[\s>]|<input[\s>]|<textarea[\s>]/i.test(h));
  check('dashboard.js: tiada sink berbahaya (innerHTML/eval/document.write)', !/\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(/.test(js));
  check('dashboard.js: tiada fetch/XHR/beacon sendiri; semua panggilan melalui ERPK_SESSION.callApi', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(js) && /\.callApi\(/.test(js));
  const acts = [...js.matchAll(/action:\s*'([^']+)'/g)].map(m => m[1]).sort();
  check('dashboard.js: hanya tiga aksi: catalog.get, grid.get dan marks.set (tiada aksi pengguna/lain)', JSON.stringify(acts) === JSON.stringify(['catalog.get', 'grid.get', 'marks.set']), JSON.stringify(acts));
  check('dashboard.js: kemasukan markah hanya dibuka apabila server memulangkan edit.on === true; tiada pintu sebelah klien', /function editOn\(\) \{ return !!\(S\.grid && S\.grid\.edit && S\.grid\.edit\.on === true\); \}/.test(js) && (js.match(/editOn\(\)/g) || []).length >= 4);
  check('dashboard.js: muatan marks.set hanya e, d, v, b (+ classId, unitCode); IC/nama/sesi tidak dihantar', /changes: chunk\.map\(function \(d\) \{ return \{ e: d\.e, d: d\.d, v: d\.v, b: d\.base \}; \}\)/.test(js));
  check('dashboard.js: kelas butang KK daripada peta tetap KK_CLASS (bukan data); teks daripada KK_TEXT', /KK_CLASS\[kc\]/.test(js) && /KK_TEXT\[kc\]/.test(js) && /var kc = has\(KK_CLASS, cur\) \? cur : ''/.test(js));
  check('dashboard.js: tiada tulis tanpa pengesahan: simpan dilumpuhkan jika ada sel tidak sah; had kelompok 40 sama dengan server', /good === 0 \|\| bad > 0/.test(js) && /MAX_BATCH = 40/.test(js));
  check('dashboard.js: amaran jika tinggalkan perubahan belum disimpan (beforeunload + sahkan tukar kelas/unit)', /beforeunload/.test(js) && /function leaveOk\(\)/.test(js) && (js.match(/leaveOk\(\)/g) || []).length >= 4);
  check('dashboard.js: No. KP tidak dirujuk', !/ic_number|icNumber|\bic\b\s*[:=]|no\.?\s*kp/i.test(js.replace(/\/\*[\s\S]*?\*\//, '')));
  check('dashboard.js: tiada sessionStorage/cookie/console/location (token tidak bocor); localStorage hanya kunci erpk_anim',
    !/sessionStorage|document\.cookie|console\.|location\./.test(js) && (js.match(/localStorage\.\w+\(\s*'([^']*)'/g) || []).every(x => /'erpk_anim'/.test(x)));
  check('dashboard.js: kelas CSS daripada data hanya melalui senarai putih (RPK_LABEL / kelas tetap)',
    /has\(RPK_LABEL, r\) \? 'pill ' \+ r : 'pill NONE'/.test(js) && /v\.classList\.add\(c\.kk\)/.test(js) && /out\.kk = m\.k === 'TELAH_DINILAI' \? 'D' : 'B'/.test(js));
  check('dashboard.js: KA/PA/Akhir tidak dikira dan tidak dipaparkan', !/0\.30|0\.70|\bKA %|\bPA %/.test(js));
}

console.log('\n' + pass + ' PASS, ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
