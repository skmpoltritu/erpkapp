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
- `tests/marks.test.js`: ujian mock penulisan markah, konflik, audit dan gulung balik.
- `tests/grid-cache.test.js`: ujian mock cache grid, bacaan berkelompok dan invalidasi (`node tests/grid-cache.test.js`).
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

## Grid cache — perubahan branch, belum live

`grid.get` berkongsi satu pemegang fail untuk semua tab akademik, membaca setiap tab sekali dan membina indeks di memori. Untuk `STUDENTS`, header dibaca dahulu, kemudian hanya blok lajur dalam senarai putih dibaca; julat yang mengandungi nilai IC tidak disentuh.

Snapshot item, pelajar, markah, status RPK dan masa kemas kini dicache selama 30 saat bagi setiap kelas/unit. Sesi, rekod pengguna/peranan, kelas, unit aktif dan `edit`/pintu tulis disemak segar setiap kali. Cache ini berkongsi data mengikut polisi sementara DEC-038 (semua peranan aktif boleh melihat semua kelas); apabila DEC-037 dibina, skop kebenaran mesti disemak sebelum menggunakan snapshot.

Cache miss mencuba kunci skrip yang sama dengan `marks.set` melalui `tryLock(2000)`. Jika berjaya, cache disemak sekali lagi, kemudian sumber dibaca dan cache diisi ketika kunci masih dipegang. Jika kunci masih sibuk selepas percubaan itu, grid dibina terus daripada sumber tanpa sebarang `cache.put` atau `releaseLock`; ini mengelakkan `SERVER_ERROR` akibat tamat masa menunggu kunci bacaan. Had 2 saat ialah masa menunggu kunci sahaja, bukan jumlah masa memuat grid. `marks.set` membatalkan snapshot kelas/unit **sebelum** mutasi pertama dalam kunci itu dan menjalankan `SpreadsheetApp.flush()` sebelum melepaskan kunci, termasuk selepas gulung balik. Hanya laluan yang mendapat kunci dibenarkan mengisi cache, jadi laluan fallback tidak boleh mengisi semula snapshot lapuk selepas simpan. NOOP/CONFLICT/REJECTED tanpa mutasi tidak membuang cache. Jika invalidasi gagal, simpan ditolak sebelum sebarang mutasi; cache get/put yang gagal pula beralih kepada bacaan segar. Payload melebihi 95,000 bait UTF-8 dilangkau daripada cache.

Fallback tanpa kunci ialah bacaan terbaik pada waktu itu, seperti laluan baca asal: ia boleh bertindih dengan writer dan memaparkan perubahan sementara, termasuk perubahan yang kemudian digulung balik. Ia tidak menjamin snapshot transaksi yang konsisten. Bacaan ini tidak dicache; permintaan berikutnya membaca semula sumber.

Perubahan sumber di luar `marks.set` (termasuk status RPK, enrolmen dan definisi item) boleh mengambil sehingga 30 saat untuk terlihat. Penulisan sentiasa menyemak data dan kunci RPK segar, dan tidak mempercayai snapshot. Tiada tindakan pengurusan RPK/batch baharu dibina dalam perubahan ini.

Pengukuran menggunakan **data sintetik sahaja**, 12 pelajar × 23 item:

| Panggilan per `grid.get` | Asal | Baharu: cache miss | Baharu: cache hit |
| --- | ---: | ---: | ---: |
| Buka fail Sheets | 8 | 2 | 2 |
| `getValues()` termasuk semakan pengguna | 8 | 10 | 3 |

Cache miss menambah dua bacaan untuk mengelakkan nilai IC daripada dibaca; jumlah bacaan tidak meningkat apabila bilangan pelajar dinaikkan daripada 1 kepada 12 dan 120. Cache hit membaca `USERS`, `CLASSES` dan `ACADEMIC_UNITS` sahaja. Respons sebelum/selepas mempunyai hash yang sama untuk fixture pengukuran.

Jalankan ukuran panggilan (bukan masa Google sebenar): `node tests/grid-cache.test.js --measure`.

- **PASS:** 271 ujian tempatan (238 asal + 33 ujian grid/cache), termasuk keselamatan statik CSP dan kawalan sesi/peranan.
- **FAIL:** 0 dalam suite tempatan.
- **NOT VERIFIED:** latensi Google sebenar, eksekusi Google bertindih, kuota dan cache pada Apps Script sebenar. Simulasi susunan pembaca/penulis bukan bukti concurrency Google.
- **Status penghantaran:** branch/PR sahaja; tiada deployment Apps Script, perubahan data rasmi atau Script Properties. Kontrak API dan pengiraan akademik tidak berubah. Pulihkan `Code.gs` sebelum perubahan ini untuk membatalkan cadangan kod; backend live belum disentuh.

Rujukan API: [Cache](https://developers.google.com/apps-script/reference/cache/cache), [Lock](https://developers.google.com/apps-script/reference/lock/lock).

