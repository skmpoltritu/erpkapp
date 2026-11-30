# eRPK app

Paparan web untuk eRPK (SKM OLP, ITU): log masuk Google dan key-in markah.

- `index.html`: halaman log masuk (Google Identity Services).
- `dashboard.html`: pratonton papan markah. Data rekaan, belum disambung ke eRPK_DATA.
- `backend/Code.gs`: Google Apps Script yang mengesahkan token Google dan menyemak jadual USERS.
- `data/papers.json`: tajuk kertas KT dan KK daripada jadual pembahagian WIM A014.
- `tests/login.test.js`: ujian mock untuk logik log masuk (`node tests/login.test.js`).

Repo ini tidak mengandungi rahsia atau data pelajar. Client ID Google ialah nilai awam.
Dokumentasi dan keputusan projek berada dalam repo `skmpoltritu/erpk`.
