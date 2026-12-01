# eRPK app

Paparan web eRPK (SKM OLP, ITU): log masuk Google, urus pengguna (Superadmin) dan papan markah.

- `index.html`: log masuk (Google Identity Services).
- `dashboard.html`, `assets/dashboard.js`: papan markah dan key in markah item.
- `pengguna.html`, `assets/pengguna.*`: urus pengguna (SUPERADMIN sahaja).
- `assets/guard.js`: pengawal sesi di sisi pelayar.
- `backend/Code.gs`: Google Apps Script (API). Semakan peranan dan kebenaran sebenar dibuat di server.
- `data/papers.json`: tajuk kertas.
- `tests/`: ujian mock (Google palsu).

Jalankan ujian: `for f in tests/*.test.js; do node $f || break; done`

## Kemas kini backend

Salin `backend/Code.gs` ke projek Apps Script secara manual, kemudian Deploy > Manage deployments > Version: New version. Alamat Web App tidak berubah.

## Keselamatan

`index.html` dan `dashboard.html` guna CSP yang mengunci skrip inline mengikut hash. Jika skrip inline diubah, jalankan `node tests/security.test.js`, kemas kini hash `sha256-...` dalam meta CSP, dan uji semula. Jangan tambah skrip inline atau `style=` pada `pengguna.html`. Guard ialah kawalan antara muka sahaja.

## Repo awam

Repo ini awam. Jangan tambah rahsia, token, data pelajar, atau pautan/ID spreadsheet dan Drive. Client ID Google ialah nilai awam. Dokumentasi dan status ujian ada dalam repo persendirian.
