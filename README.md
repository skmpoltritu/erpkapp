# eRPK app

Paparan web untuk eRPK (SKM OLP, ITU): log masuk Google, urus pengguna (Superadmin sahaja) dan papan markah (paparan dan key in markah item).

- `index.html`: halaman log masuk (Google Identity Services). Selepas berjaya, terus ke `dashboard.html`.
- `dashboard.html`: papan markah sebenar. Data terus daripada eRPK_DATA melalui `catalog.get` dan `grid.get`; kemasukan markah item melalui `marks.set` hanya jika server membuka pintu tulis untuk kelas itu (`edit.on`). Tiada KA/PA/Akhir (peraturan belum disahkan). Dikawal oleh `assets/guard.js`.
- `pengguna.html`: skrin "Urus pengguna" untuk SUPERADMIN sahaja (senarai, tambah, tukar nama atau peranan, nyahaktif dan aktifkan semula). Tiada fungsi padam. Halaman ini hanya antara muka; semakan sebenar dibuat di server.
- `assets/guard.js`: pengawal sesi (sahkan sesi melalui API, kunci halaman jika gagal, butang Log keluar, pautan "Urus pengguna" untuk SUPERADMIN).
- `assets/pengguna.js`, `assets/pengguna.css`: skrip dan gaya skrin Urus pengguna (tiada skrip inline).
- `assets/dashboard.js`: logik papan markah dan kemasukan markah item (DOM dibina dengan `textContent`, tiada `innerHTML`).
- `backend/Code.gs`: Google Apps Script. Log masuk dan sesi (`login`, `me`, `logout`), `users.list`, `users.create`, `users.update` (SUPERADMIN sahaja), data akademik baca sahaja `catalog.get`, `grid.get`, dan penulisan markah item `marks.set` (semua peranan aktif buat sementara; TERTUTUP secara lalai, hanya kelas dalam Script property `MARKS_WRITE_CLASSES`; konflik, audit dan gulung balik; No. KP tidak pernah dibaca).
- `data/papers.json`: tajuk kertas KT dan KK daripada jadual pembahagian WIM A014.
- `tests/helpers.js`: pembantu ujian backend (Google palsu).
- `tests/login.test.js`: ujian mock untuk logik log masuk (`node tests/login.test.js`).
- `tests/users.test.js`: ujian mock untuk urus pengguna dan ikatan sesi (`node tests/users.test.js`).
- `tests/catalog.test.js`: ujian mock untuk `catalog.get` dan `grid.get` (`node tests/catalog.test.js`).
- `tests/security.test.js`: ujian keselamatan statik (`node tests/security.test.js`).

Jalankan semua ujian: `for f in tests/*.test.js; do node $f || break; done`

## Mengemas kini backend

`backend/Code.gs` disalin ke projek Apps Script "eRPK API" secara manual. Selepas itu: Deploy, Manage deployments, ubah penempatan sedia ada kepada Version: New version. Alamat Web App tidak berubah. Selagi tidak di-deploy semula, perubahan pada fail ini tidak berkuat kuasa.

## Keselamatan (baca sebelum mengubah mana-mana halaman)

`index.html` dan `dashboard.html` ada Content-Security-Policy (meta) yang **mengunci skrip inline mengikut hash**.
Jika kandungan mana-mana `<script>` inline diubah walau satu aksara, hash tidak lagi sepadan dan
**pelayar akan menyekat skrip itu** (halaman nampak rosak). Selepas ubah skrip inline:

1. Jalankan `node tests/security.test.js`. Ujian akan memaparkan hash yang dijangka.
2. Kemas kini nilai `sha256-...` dalam meta CSP halaman itu.
3. Uji semula sebelum terbit.

`dashboard.html` kini hanya ada satu skrip inline (latar WebGL). Logik papan markah berada dalam `assets/dashboard.js` (`script-src 'self'`), jadi mengubah logik tidak menukar hash.

`pengguna.html` tiada skrip inline (`script-src 'self'`), jadi tiada hash untuk dikemas kini. Jangan tambah skrip inline atau atribut `style=` pada halaman itu.

Perkara lain yang dikunci oleh ujian: `API_URL` dan `SESSION_KEY` mesti sama dalam `index.html` dan
`assets/guard.js`; tiada `innerHTML`/`eval`; token tidak masuk URL; guard menolak berjalan dalam iframe.
Guard ialah kawalan antara muka sahaja: setiap panggilan API mesti disahkan token dan peranan oleh GAS.

Peraturan pengguna (diuji di `tests/users.test.js`): `user_id` tidak diubah atau digunakan semula; sesi diikat pada `google_subject_id`; SUPERADMIN tidak boleh mengubah peranan atau status sendiri; sekurang-kurangnya seorang SUPERADMIN ACTIVE mesti kekal.

## Status ujian

Semua ujian di atas guna Google palsu (mock), jadi tidak membuktikan log masuk Google sebenar. Rekod lengkap PASS, FAIL dan NOT VERIFIED ada dalam repo dokumentasi.

## Repo awam

Repo ini awam. Ia tidak mengandungi rahsia, data pelajar, atau pautan dan ID spreadsheet atau Drive; jangan tambah. Client ID Google ialah nilai awam.
Dokumentasi dan keputusan projek berada dalam repo `skmpoltritu/erpk` (persendirian).
