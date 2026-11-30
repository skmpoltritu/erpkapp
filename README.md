# eRPK app

Paparan web untuk eRPK (SKM OLP, ITU): log masuk Google dan key-in markah.

- `index.html`: halaman log masuk (Google Identity Services). Selepas berjaya, terus ke `dashboard.html`.
- `dashboard.html`: pratonton papan markah. Data rekaan, belum disambung ke eRPK_DATA. Dikawal oleh `assets/guard.js`.
- `assets/guard.js`: pengawal sesi dashboard (sahkan sesi melalui API, kunci halaman jika gagal, butang Log keluar).
- `backend/Code.gs`: Google Apps Script yang mengesahkan token Google dan menyemak jadual USERS.
- `data/papers.json`: tajuk kertas KT dan KK daripada jadual pembahagian WIM A014.
- `tests/login.test.js`: ujian mock untuk logik log masuk (`node tests/login.test.js`).
- `tests/security.test.js`: ujian keselamatan statik (`node tests/security.test.js`).

## Keselamatan (baca sebelum mengubah `index.html` atau `dashboard.html`)

Kedua-dua halaman ada Content-Security-Policy (meta) yang **mengunci skrip inline mengikut hash**.
Jika kandungan mana-mana `<script>` inline diubah walau satu aksara, hash tidak lagi sepadan dan
**pelayar akan menyekat skrip itu** (halaman nampak rosak). Selepas ubah skrip inline:

1. Jalankan `node tests/security.test.js`. Ujian akan memaparkan hash yang dijangka.
2. Kemas kini nilai `sha256-...` dalam meta CSP halaman itu.
3. Uji semula sebelum terbit.

Perkara lain yang dikunci oleh ujian: `API_URL` dan `SESSION_KEY` mesti sama dalam `index.html` dan
`assets/guard.js`; tiada `innerHTML`/`eval`; token tidak masuk URL; guard menolak berjalan dalam iframe.
Guard ialah kawalan antara muka sahaja: apabila data sebenar disambung, setiap panggilan API mesti
disahkan token oleh GAS.

Repo ini tidak mengandungi rahsia atau data pelajar. Client ID Google ialah nilai awam.
Dokumentasi dan keputusan projek berada dalam repo `skmpoltritu/erpk`.
