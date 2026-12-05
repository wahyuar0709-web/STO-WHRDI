# FRONTEND TEST RESULTS — RDI-STO PWA (Re-Tested Multi-Angle)

**Tanggal Pengujian:** 2026-12-04 (Termasuk Uji Ulang Multi-Sudut Pandang)  
**Target:** `http://localhost:3000/` serta analisis statis, CSS cascade, dan Node.js VM terhadap `/index.html`, `/sw.js`, `/manifest.json`, `/xlsx-worker.js`, `/server.js`, dan `/Code.gs`.  
**Catatan Keterbatasan Lingkungan Uji:** Container memiliki `node v22.23.5`, `bun`, `python3`, dan `curl`, namun **tidak memiliki binary browser headless** (`chromium` / `google-chrome` / `playwright`) maupun `lighthouse`. Pengujian rendering piksel multi-viewport (320px–1920px), sentuhan nyata perangkat seluler, dan metrik Core Web Vitals Lighthouse dicatat jujur sebagai **`NOT TESTED`**.

---

## 1. Pengujian Server HTTP, PWA Manifest & Service Worker (Live `localhost:3000`)

| ID Uji | Skenario Pengujian | Metode | Hasil | Bukti Aktual & Analisis Multi-Sudut Pandang |
|---|---|---|---|---|
| `HTTP-01` | Ketersediaan seluruh 11 aset `APP_SHELL` (`sw.js:2–14`) | `curl` ke `http://localhost:3000` | `PASS` | Seluruh 11 path (`/`, `/index.html`, `/manifest.json`, `/sw.js`, `/xlsx-worker.js`, `/xlsx.min.js`, `/jspdf.min.js`, 4 ikon) merespons `200 OK` dengan MIME type benar. |
| `HTTP-02` | Header `Cache-Control` `/sw.js`, `/`, `/xlsx-worker.js` | `curl -sI` | `PASS` | `/sw.js`: `no-cache, no-store, must-revalidate`; `/`: `public, max-age=0`; `/xlsx-worker.js`: `public, max-age=0`. |
| `HTTP-03` | Perilaku 404 pada `/favicon.ico` & path aset non-eksisten (`/nonexistent-test.js`) | `curl` | `FAIL` | Keduanya mengembalikan `HTTP 200 OK` + `Content-Type: text/html; charset=UTF-8` (`625.710 B`) karena fallback `server.js:18–20`, berisiko di-cache oleh `sw.js:68` (`if (res && res.ok)`). |
| `HTTP-04` | Paparan berkas backend/repo di root server (`server.js:13`) | `curl -sI` ke `/Code.gs` dan `/package.json` | `FAIL` | `/Code.gs` merespons `200 OK` (`98.765 B`), `/package.json` `200 OK` (`376 B`). Catatan perspektif keamanan: `Code.gs` tidak menyimpan secret/password hardcode (`GANTI_PASSWORD_INI`), namun tetap mengekspos logika & skema backend bila Express dipakai publik. |
| `PWA-01` | Validasi `manifest.json` & keberadaan ikon fisik | JSON + `fs.existsSync` | `PASS` | `id: "/"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`; 4 ikon valid (`192x192`, `512x512`, `maskable 512x512`, `icon.svg`). |
| `AUD-01` | Audit kerentanan dependensi NPM (`express`) | `bun audit` | `PASS` | `No vulnerabilities found (checked 67 packages) [132.00ms]`. |

---

## 2. Pengujian Sintaks, DOM Integrity, Alur Pemanggil & Logika Inti (Node.js VM)

| ID Uji | Skenario Pengujian | Metode | Hasil | Bukti Aktual & Analisis Multi-Sudut Pandang |
|---|---|---|---|---|
| `SYN-01` | Validasi sintaks JS `<script>` utama, `sw.js`, dan `xlsx-worker.js` | `new vm.Script(...)` | `PASS` | Ketiga berkas valid tanpa `SyntaxError`. |
| `DOM-01` | Kecocokan `document.getElementById('...')` statis vs `id="..."` di HTML/JS | Pemindaian regex lintas berkas | `FAIL` (Non-crash) | 4 ID mati ditemukan: `#hdr-brand-name` (`2738`), `#hdr-sub-badge` (`2741`), `#hdr-versi-info` (`2744`), `#home-accounts-chip-op` (`3747`). Aman dari crash karena guarded `if (el)`, namun merupakan dead code. |
| `DOM-02` | Validasi properti ikon `SVG.*` | Pemindaian `const SVG` vs pemakaian | `FAIL` | `const SVG` (`2752–2759`) hanya mendefinisikan `check, error, warn, cloud, loader, info`. Baris `9141` (`renderStoAuditReport`) merujuk `SVG.box` → `typeof SVG.box === 'undefined'`, mencetak literal `"undefined"` pada item pending di mobile card. |
| `DOM-03` | Uji caller `startSampling()` (`4317–4318`) | `grep` seluruh caller di `index.html` | `PARTIAL` (Downgraded P1→P3) | Hanya memiliki 1 caller di `<button id="btn-start-solo" onclick="startSampling()">` (`2240`), sehingga klik user normal selalu memiliki `event.target.closest('button')`. Tetap kurang defensif bila dipanggil non-DOM. |
| `DATA-01` | Simulasi simpan & baca format kompak `v2` (`> 350` baris) | Node VM: `encodeSessionDataJson(rows400, true)` → `JSON.parse()` vs `unpackSessionRowsClient()` | `FAIL` | `encodeSessionDataJson` menghasilkan `{__v:2, cols, rows}` (`14.681 B`). `StoLocalDB` readers di `4859`, `4908`, dan `7061` sudah memakai `unpackSessionRowsClient()`, sedangkan 5 pembaca lain (`3219, 3292, 3652, 4737, 9455`) masih memakai `JSON.parse()` dan mengabaikan data `v2`. |
| `LOGIC-01` | Uji klasifikasi varians `classifyVariance(fisik, sistem, tol=2)` | Node VM sandbox | `PASS` | Semua cabang (`match`, `minor`, `major`, `unrecorded`, `criticalShort`, `0/0`) selaras 100% dengan `Code.gs:1330–1346`. |

---

## 3. Pengujian Keamanan, CSS Cascade & Aksesibilitas Multi-Sudut Pandang

| ID Uji | Skenario Pengujian | Metode | Hasil | Bukti Aktual & Analisis Multi-Sudut Pandang |
|---|---|---|---|---|
| `SEC-01` | Uji breakout argumen `onclick="... '${escapeHtml(val)}'"` & penelusuran sumber data | Node VM + telusur asal variabel di `Code.gs`/`index.html` | `FAIL` (Downgraded P1→P2) | `escapeHtml("op');alert(1);//")` menjadi `op&#39;...` dan terdekode browser menjadi `'` sebelum JS dievaluasi. Namun di backend: `username` dibatasi `[a-zA-Z0-9_.]{3,30}` (`Code.gs:461`) dan `sessionId` adalah UUID; **hanya `sheetName`** (`Code.gs:610` `safeSheetName` mengizinkan `'`) yang realistis memicu syntax break/injeksi di `4566` & `4609`. |
| `SEC-02` | Uji bypass validasi Cloud Sync URL (`11155`, `12307`) | Node assertion + cek CSP `<meta>` | `FAIL` (Mitigasi parsial CSP) | `https://evil.com/?q=script.google.com` lolos `.includes('script.google.com')`, meski CSP `connect-src` (`index.html:13`) membatasi fetch ke domain Google Scripts di browser modern. |
| `A11Y-01` | Uji ulang kontras warna **berdasarkan CSS cascade & override `body.dark` aktual** | Kalkulator relative luminance WCAG 2.2 AA pada hex aktual & alpha-blend `rgba()` | `PASS` (kecuali 1 minor token) | **Koreksi uji sebelumnya:** `body.dark` ternyata SUDAH meng-override teks tombol menjadi tinta gelap (`#061220` / `#052016`) di baris `478, 490, 767, 995, 1377, 1557` → `.btn-primary` (`6.40:1`), `.btn-green` (`8.92:1`), `.btn-danger` (`7.51:1`), `.smp-step.cur` (`6.40:1`), `.calc-key.eq` (`6.40:1`), `--warn` (`7.70:1`) **SEMUANYA LULUS AA**. Satu-satunya yang sedikit di bawah `4.5:1` adalah `.bnav-item.active` (`#3B9BF0` di atas `rgba(59,155,240,.16)` over `#161E2E`) = **`4.42:1`**. |
| `A11Y-02` | Audit elemen klik non-semantik (`<div onclick>`, `<th onclick>`, `<tr onclick>`) | Pemindaian HTML & JS | `FAIL` | 15 `<div onclick>` statis + 3 `<div onclick>` dinamis + `<th>`/`<tr>` klik tanpa `role="button"`, `tabindex="0"`, atau handler `Enter`/`Space`. |
| `A11Y-03` | Audit modal ARIA, `Escape`, focus trap, label input, dan `< 16px` / `< 44px` | Inspeksi HTML/JS/CSS lintas `@media` | `PARTIAL / FAIL` | **Positif:** semua 7 modal SUDAH punya `role="dialog"`, `aria-modal="true"`, label/labelledby, serta **semuanya** mendukung `Escape` (`12513–12522`). **Kekurangan:** tidak ada *focus trap*, return focus, `aria-hidden` latar, dan `#login-overlay` tanpa ARIA dialog; 12 input statis tanpa label; **5 rule `<input>`/`<select>` aktual** berukuran `< 16px` (`933, 943, 1243, 1302, 6426`); ~13 jenis tombol/input interaktif aktual `< 44px`. |

---

## 4. Pengujian Runtime Browser, Responsif & Performa (`NOT TESTED`)

| ID Uji | Cakupan Pengujian | Status | Alasan Teknis |
|---|---|---|---|
| `RESP-01..08` | Uji layout & horizontal overflow pada 8 breakpoint (`320px`, `360px`, `390px`, `430px`, `768px`, `1366px`, `1440px`, `1920px`) | `NOT TESTED` | Tidak ada Chromium/Playwright di container untuk merender DOM aktual & mengukur overflow. |
| `LH-01` | Lighthouse Performance (LCP, INP, CLS), PWA Installability, Accessibility, Best Practices | `NOT TESTED` | Tidak ada CLI `lighthouse` maupun Chromium di container. |
| `INT-01` | Pengujian E2E klik langsung, navigasi keyboard, simulasi offline DevTools & Google Sheets live | `NOT TESTED` | Memerlukan browser runtime dan kredensial produksi (dilarang disentuh dalam audit read-only). |

> **Catatan Konteks Historis (`/_uji/HASIL-25-Okt.md`):** Skrip uji historis Playwright (`smoke.py`, `integrasi.py`) mencatat pengujian terdahulu di mesin developer sebelum iterasi ini; hasil tersebut tidak menggantikan status `NOT TESTED` untuk audit versi `4.63`/`sw.js v4.64`.
