# FRONTEND AUDIT REPORT — RDI-STO PWA (Verified Multi-Angle)

**Tanggal Audit:** 2026-12-04 (Diperbarui pasca Uji Ulang Multi-Sudut Pandang)  
**Versi Terdeteksi:** Frontend `APP_VERSION = '4.63'` (`index.html:2565`) | Service Worker `rdi-sto-v4.64-perf-opt` (`sw.js:1`) | Backend Contract `Code.gs v3.9` | Dokumentasi `README.md v4.51`  
**Prinsip Kepatuhan:** *Read-only audit*. Tidak ada perubahan pada `index.html`, `sw.js`, `server.js`, `Code.gs`, Google Sheets, atau data produksi. Pengujian browser visual multi-viewport & Lighthouse ditandai jujur sebagai **`NOT TESTED`**.

---

## 1. Executive Summary

**RDI-STO** adalah PWA inventaris Stock Take Opname gudang yang fungsionalitas intinya sudah teruji matang di sisi offline (`StoLocalDB` IndexedDB), sinkronisasi kolaboratif (`_Counts` + `seq`), parsing Excel off-main-thread (`xlsx-worker.js`), dan toleransi batas sel Google Sheets (`DATAJSON_MAX_CHARS = 240.000` + kompresi tuple `v2`).

Melalui **uji ulang multi-sudut pandang** (kode runtime, CSS cascade aktual, asal input backend `Code.gs`, dan alur operasional lapangan):
- **1 temuan terdahulu dibatalkan sebagai False Positive:** Mode Gelap (`body.dark`) ternyata *sudah* memiliki override teks gelap (`#061220` / `#052016`) pada tombol/badge utamanya sehingga lulus WCAG 2.2 AA (`6.40:1`–`8.92:1`), menyisakan hanya 1 kontras minor `4.42:1` pada `.bnav-item.active` (`UX-009`).
- **3 temuan dikalibrasi ulang** berdasarkan konteks pemanggil nyata dan validasi backend (`BUG-004` P1→P3, `POT-001` P1→P2, `BUG-007` P2→P3).
- **6 temuan P1 (High) terkonfirmasi kokoh:** hilangnya visibilitas draft/sesi lokal >350 baris di 5 pembaca `JSON.parse()` mentah (`BUG-002`), render teks `"undefined"` dari `SVG.box` pada kartu mobile laporan STO (`BUG-001`), paparan publik `/Code.gs` & `/package.json` lewat `server.js` (`BUG-005`), 18 kontrol klik tanpa aksesibilitas keyboard (`UX-001`), modal/login tanpa *focus trap* & isolasi latar (`UX-002`), dan 1,0 MB JS *render-blocking* di `<head>` (`PERF-001`).

**Rekapitulasi Akhir 35 Temuan Terverifikasi:** `0 P0 (Critical)` · **`6 P1 (High)`** · **`20 P2 (Medium)`** · **`9 P3 (Low)`** · `0 P4`.

---

## 2. Project Architecture

- **Frontend:** Monolithic Single-File HTML5/CSS3/Vanilla JS (`/index.html`, `625.710 B`, `12.627` baris: `1.613` baris `<style>`, `929` baris DOM statis, `10.063` baris `<script>`).
- **Web Worker:** `/xlsx-worker.js` (`204` baris) memakai `xlsx.min.js` (`437,2 KB`) di worker thread.
- **PWA Layer:** `/manifest.json` + `/sw.js` (`80` baris, `APP_SHELL` 11 aset total ~`1,68 MB`).
- **Server HTTP:** `/server.js` (`25` baris, Express `4.21.2` di port `3000`).
- **Backend & Database:** `/Code.gs` (`2.424` baris, Google Apps Script v3.9) — hanya dibaca untuk verifikasi kontrak API.

---

## 3. Daftar Halaman dan Komponen

Pemetaan lengkap seluruh halaman, 8 modal/overlay, dan modul infrastruktur beserta status per komponen tersedia di **`/FRONTEND-COMPONENT-INVENTORY.md`**:
- **Halaman (`showPage`):** `#page-home`, `#page-accounts`, `#page-sampling`, `#page-upload`, `#page-history`, `#page-dashboard`, `#page-settings`.
- **Overlay/Modal:** `#login-overlay`, `#modal-settings`, `#modal-ios-install`, `#modal-new-account`, `#modal-new-item`, `#modal-session-detail`, `#modal-confirm`, `#modal-calc`.

---

## 4. UI/UX Audit

- **Tema Terang & Gelap (Hasil Re-Evaluasi):** Mode Terang (`4.84:1`–`17.85:1`) dan seluruh tombol/badge utama Mode Gelap (`body.dark`, `5.66:1`–`15.22:1`) sudah memenuhi WCAG 2.2 AA berkat override `#061220` & `#052016` pada baris `478, 490, 767, 995, 1377, 1557`. Satu-satunya pasangan sedikit di bawah ambang `4.5:1` adalah `.bnav-item.active` (`#3B9BF0` di atas `rgba(59,155,240,.16)` over `#161E2E`) sebesar **`4.42:1`** (`UX-009`, P3).
- **Konsistensi CSS:** `renderHomeResumeSlot()` (`3246`) menggunakan `.home-resume-main` sedangkan aturan CSS (`364`) menarget `.home-resume-tx` (`BUG-008`).
- **Alur Navigasi & URL Server:** `.bottom-nav` mobile (<768px) menyembunyikan `Dasbor`, `Gudang`, dan `Pengaturan` (`UX-005`), sementara `#login-change-server` terkunci `hidden` permanen meski fungsi `toggleLoginServer()` ada (`BUG-007`, catatan: `CLOUD_URL` memang ditanam di kode `2808` agar operator gudang tidak salah ubah server).

---

## 5. Responsive Audit

Breakpoin CSS: mobile `< 520px`, `@media (min-width: 520px)`, `@media (max-width: 767px)`, `@media (min-width: 768px)` (Rail 76px), `@media (min-width: 1024px)` (Sidebar 224px–240px).

| Breakpoint Target | Status Pengujian Visual | Catatan Analisis Kode & CSS Multi-Sudut Pandang |
|---|---|---|
| `320px`, `360px`, `390px`, `430px` (Mobile) | `NOT TESTED` (tidak ada Chromium) | Analisis CSS menemukan **5 rule `<input>`/`<select>` aktual** `< 16px` (`933, 943, 1243, 1302, 6426`) yang memicu auto-zoom iOS Safari (`UX-003`), beberapa target sentuh interaktif `30px–40px` (`UX-004`), serta teks `"undefined"` dari `SVG.box` pada kartu mobile laporan STO (`BUG-001`). |
| `768px` (Tablet) | `NOT TESTED` | Transisi ke rail kiri vertikal 76px. |
| `1366px`, `1440px`, `1920px` (Laptop/Desktop) | `NOT TESTED` | Sidebar kiri penuh dan tampilan tabel laporan desktop (`.sto-rpt-desktop`). |

---

## 6. Interaction Audit

- **Bug Interaksi Terkonfirmasi:**
  - `renderStoAuditReport()` (`9141`) memakai `SVG.box` yang `undefined` (`BUG-001`).
  - `startSampling()` (`4317–4318`) mengakses `event.target.closest('button')` tanpa guard `event` / null check, namun penelusuran caller (`grep`) membuktikan satu-satunya pemanggil adalah klik `#btn-start-solo` (`2240`) sehingga di pemakaian normal tetap berjalan (`BUG-004`, diturunkan ke P3).
  - 4 dead query `getElementById()` aman-guarded namun tidak berefek (`BUG-010`).
- **Aksesibilitas Interaksi:** 18 elemen klik non-semantik (`<div onclick>`, `<th>`, `<tr>`) memblokir navigasi keyboard (`UX-001`). Seluruh 7 modal sudah mendukung `Escape` (`12513–12522`) & `aria-modal="true"`, namun belum memiliki *focus trap* dan pengembalian fokus (`UX-002`).

---

## 7. Form & Data Display Audit

- **Persistensi & Validasi:**
  - `saveNewItem()` (`6318`) tidak memanggil `scheduleAutosave()`; `applyMultiLocResult()` (`8427`) & `applyCalcResult()` (`8500`) memperbarui `calcNote` sesudah `updateStokFisik()` (`POT-003`).
  - Validasi URL Cloud Sync memakai `.includes('script.google.com')` yang lemah secara logika, meski CSP `connect-src` menahan domain asing di browser modern (`POT-002`).
  - Non-admin di `page-upload` bisa memilih dan menunggu parsing Excel sebelum mengetahui tombol Upload nonaktif (`UX-007`).
- **Tampilan Data & Format Kompak `v2`:**
  - `resumeSampling()` (`4859`) & `checkResumeBanner()` (`4908`) sudah memakai `unpackSessionRowsClient()`, sedangkan 5 pembaca lokal di Beranda (`3219, 3292, 3652`), Detail Sesi (`4737`), dan Dasbor (`9455`) memakai `JSON.parse()` mentah sehingga sesi `> 350` item gagal tampil (`BUG-002`).

---

## 8. Google Sheets Integration Audit

- `callApi()` (`6777`) solid dengan `Content-Type: text/plain;charset=utf-8`, `AbortController`, retry backoff, serta deteksi `BUSY` / `AUTH_EXPIRED` / `TOO_LARGE`.
- **Celah Sisi Frontend:**
  1. 4 pemanggilan `fetch()` langsung (`3899, 10996, 12275, 12291`) melewati `callApi()` (`BUG-006`).
  2. `confirmAndUploadExcel()` (`11699`) mengirim semua baris sekaligus tanpa chunking, dan `getMaster` tidak memanfaatkan paginasi `limit`/`offset` (`POT-005`). *Catatan risiko kritis:* `mode === 'replace'` di `Code.gs:817` menghapus seluruh baris sheet sebelum menulis ulang, sehingga chunking `replace` tidak boleh dikirim sebagai beberapa `replace` berurutan.
  3. `deleteAccount()` (`3952`) hanya menghapus entri gudang di `localStorage` sehingga muncul lagi saat sync cloud (`POT-004`).
- **Backend Dependencies (Dicatat, Tidak Diubah):** `handleListGroupSessions()` (`Code.gs:1488`) membaca & unpack seluruh sesi `groupId` (`BE-001`), dan `handleSharedFinish()` (`Code.gs:2340`) menulis `finalRows` tanpa kompresi `v2` (`BE-002`).

---

## 9. PWA Audit

- **Manifest (`/manifest.json`):** Lengkap (`id`, `start_url`, `scope`, `display: standalone`, 4 ikon valid HTTP `200`).
- **Service Worker (`/sw.js`):**
  1. `sw.js:20` + `index.html:12613` langsung mengaktifkan SW baru (`skipWaiting` + `clients.claim`), tetapi tanpa listener `controllerchange` atau banner konfirmasi reload sehingga tab aktif terus menjalankan JS lama (`BUG-009`).
  2. `server.js:20` mengembalikan `200 text/html` untuk aset 404 (`/favicon.ico` dll.), memungkinkan `sw.js:68` menyimpan HTML ke cache aset statis (`BUG-011`).

---

## 10. Performance Audit

- **Core Web Vitals Lighthouse (LCP, INP, CLS):** **`NOT TESTED`** (tidak ada Chromium/Lighthouse di container).
- **Temuan Kinerja Terverifikasi:**
  - **`PERF-001` (P1):** `xlsx.min.js` (`437,2 KB`) dan `jspdf.min.js` (`563,3 KB`) dimuat secara sinkron *render-blocking* di `<head>` (`17–18`). Pada beban dingin (*cold load*) memblokir ~1 MB (~305 KB gzip), dan pada *warm cache* SW tetap membebani parse/eval main thread setiap halaman dibuka. *Catatan:* `exportPdf()` (`11790`) mengakses `window.jspdf` tanpa guard, sehingga penundaan/lazy-load wajib disertai promise loader agar fitur ekspor offline tidak rusak.
  - **`PERF-002` (P2):** `dashUpdateFilter()` memicu agregasi `dashCollectLoadedRows()`, SVG chart, dan full `innerHTML` di setiap ketukan `#dash-f-search`.
  - **`PERF-003` & `PERF-004` (P2):** Monolitik `625,7 KB` (`158` `.innerHTML`) dan `renderSamplingList()` tanpa virtualisasi untuk gudang >500–2.000 baris.

---

## 11. Accessibility Audit (WCAG 2.2 AA)

- **Kontras Warna (Terkoreksi):** Light mode dan tombol/badge utama Dark Mode **LULUS** WCAG 2.2 AA; hanya `.bnav-item.active` di Dark Mode yang `4.42:1` (`UX-009`).
- **Keyboard & Semantik (`UX-001`):** 18 elemen `<div onclick>` / `<th>` / `<tr>` non-keyboard.
- **Modal (`UX-002`):** Sudah punya `role="dialog"`, `aria-modal="true"`, dan `Escape`, namun belum ada *focus trap*, return focus, serta `aria-hidden` di latar; `#login-overlay` belum memakai `role="dialog"`.
- **Label, Live Region & Mobile Touch (`UX-003`, `UX-004`, `UX-006`):** 12 input statis tanpa `<label>`/`aria-label`, `#toast`/`#offline-banner` tanpa `aria-live`, 5 rule `<input>`/`<select>` `< 16px`, dan ~13 jenis kontrol interaktif `< 44px`.

---

## 12. Frontend Security Review

- **Paparan File Server (`BUG-005`, P1):** `server.js:13` melayani `/Code.gs` (`200 OK`, 98,8 KB) dan `/package.json` secara publik lewat HTTP (meski `Code.gs` tidak memuat kredensial hardcode).
- **Injeksi Atribut `onclick` (`POT-001`, P2):** 15+ handler memakai interpolasi `escapeHtml(...)` dalam argumen JS string tunggal. Penelusuran asal data menunjukkan `username` (`[a-zA-Z0-9_.]{3,30}`) dan `sessionId` (UUID) terkekang di backend, namun **`sheetName`** (`Code.gs:610` `safeSheetName`) mengizinkan karakter `'`, sehingga tab sheet dengan apostrof dapat mematahkan/menyisipkan JS di `4566` & `4609`.
- **Validasi URL (`POT-002`), Shared-Device Logout Cache (`POT-006`), dan Header HTTP (`POT-007`):** Perlu penguatan validasi URL berbasis `new URL()`, opsi bersihkan IndexedDB/cache saat logout di HP bersama, serta penambahan security headers di `server.js`. `bun audit` bersih (`0` kerentanan dari `67` paket).

---

## 13. Bug & Issue Register

> **Catatan Uji Ulang:** `BUG-003` (klaim kegagalan kontras Dark Mode tombol utama) dari iterasi sebelumnya dinyatakan **FALSE POSITIVE** setelah memverifikasi override `body.dark` di `index.html:478, 490, 767, 995, 1377, 1557`; sisa kasus nyata (`4.42:1` pada `.bnav-item.active`) dicatat sebagai `UX-009` (P3).

### A. Confirmed Bugs (10)

| ID | Halaman/Komponen | Masalah | Dampak | Severity | Bukti | Rekomendasi |
|---|---|---|---|---|---|---|
| `BUG-001` | Riwayat Detail / `renderStoAuditReport()` | `SVG.box` tidak terdefinisi pada `const SVG` saat render item pending di kartu mobile. | Muncul teks literal `"undefined"` di ikon kartu mobile detail sesi untuk baris belum dihitung. | P1 | `index.html:9141` (`SVG.box`) vs `2752–2759`; Uji `DOM-02`. | Tambahkan ikon `box` di `const SVG` atau gunakan `SVG.info`. |
| `BUG-002` | Beranda, Detail Sesi, Dasbor / `dataJson` | 5 fungsi membaca `dataJson` dengan `JSON.parse()` langsung alih-alih `unpackSessionRowsClient()`. | Draft/sesi lokal `> 350` baris berformat kompak `v2` menghilang dari Beranda, Detail, dan Dasbor. | P1 | `index.html:3219, 3292, 3652, 4737, 9455` vs `4859, 4908, 7061`; Uji `DATA-01`. | Ganti ke-5 `JSON.parse()` dengan `unpackSessionRowsClient()`. |
| `BUG-004` | Sampling / `startSampling()` | Mengakses implisit global `event.target.closest('button')` tanpa guard `event`/null check. | Berpotensi melempar `TypeError`/`ReferenceError` jika dipanggil programatik (klik UI saat ini selalu lewat `#btn-start-solo`). | P3 | `index.html:4317–4318` vs single caller di `2240`; Uji `DOM-03`. | Tambahkan guard `typeof event !== 'undefined'` dan null-check `btn`. |
| `BUG-005` | Server HTTP / `server.js` | `express.static(__dirname)` menyajikan seluruh root repositori secara terbuka. | `/Code.gs` (98,8 KB) dan `/package.json` dapat diunduh publik dengan HTTP `200 OK`. | P1 | `server.js:13–16`; Uji `HTTP-04`. | Pindahkan aset publik ke subdirektori `public/` atau gunakan allowlist file eksplisit. |
| `BUG-006` | Gudang & Admin Users / `fetch()` langsung | 4 fungsi (`saveNewAccount`, `pushAccountsToCloud`, `addAdminUser`, `toggleAdminUserActive`) melewati `callApi()`. | Tidak ada timeout `AbortController`, deteksi `AUTH_EXPIRED`, `BUSY`, ataupun status cloud sync. | P2 | `index.html:3899, 10996, 12275, 12291`. | Migrasikan ke-4 fungsi agar memanggil `callApi()`. |
| `BUG-007` | Login Overlay / `#login-change-server` | Tombol `"Ubah server"` memiliki `hidden style="display:none"` permanen meski `toggleLoginServer()` ada. | Dead control di UI login jika admin ingin mengganti `CLOUD_URL` sebelum login (saat URL sudah tertanam). | P3 | `index.html:1667, 2808, 12317`. | Tampilkan tombol saat `#login-cloud-wrap` tertutup atau hapus dead markup/fungsinya secara konsisten. |
| `BUG-008` | Beranda / `renderHomeResumeSlot()` | HTML memakai `.home-resume-main`, sedangkan CSS hanya mendefinisikan `.home-resume-tx`. | Aturan `min-width:0; flex:1 1 200px` tidak aktif di card lanjutkan sesi. | P2 | `index.html:3246` vs CSS `364`. | Ubah kelas HTML menjadi `.home-resume-tx`. |
| `BUG-009` | PWA Update & Versioning | Ketidakcocokan versi (`4.63` vs `sw.js v4.64` vs `README v4.51`) dan `SKIP_WAITING` tanpa listener `controllerchange`. | Tab aktif tetap memakai JS/DOM lama setelah SW baru aktif hingga user reload manual. | P2 | `index.html:2565, 12607–12616`; `sw.js:1, 20, 34–38`. | Sinkronkan versi dan tambah notifikasi reload pada `controllerchange`. |
| `BUG-010` | Header & Beranda / Dead DOM Queries | `applyAppInfo()` & `refreshHomeSummary()` men-query 4 ID DOM yang sudah tidak ada. | Kode mati membingungkan pemeliharaan (aman dari crash karena di-guard `if (el)`). | P2 | `index.html:2738–2745, 3747`; Uji `DOM-01`. | Bersihkan query dead ID atau tautkan ke elemen baru. |
| `BUG-011` | Server Fallback & SW Cache | `app.get('*')` mengembalikan `200 text/html` untuk `/favicon.ico` & path hilang; `sw.js` menyimpan semua `res.ok`. | Permintaan aset 404 menerima `625 KB` HTML dan dapat ter-cache SW sebagai aset statis. | P2 | `server.js:18–20`; `sw.js:68–70`; Uji `HTTP-03`. | Kembalikan `404` untuk aset hilang dan filter `Content-Type` di `sw.js`. |

### B. Potential Issues (7)

| ID | Halaman/Komponen | Masalah | Dampak | Severity | Bukti | Rekomendasi |
|---|---|---|---|---|---|---|
| `POT-001` | Riwayat, Beranda, Sesi Bersama, Gudang | 15+ `onclick="fn('${escapeHtml(val)}')"` menyisipkan variabel ke JS string literal; CSP pakai `'unsafe-inline'`. | Nama sheet (`sheetName`) dengan karakter `'` lolos `safeSheetName` (`Code.gs:610`) dan memecah/menyisipkan JS di atribut `onclick`. | P2 | `index.html:4566, 4609, 4155, 7552`; Uji `SEC-01`. | Pindah ke `data-*` + delegasi event lalu perketat CSP. |
| `POT-002` | Pengaturan & Login / Validasi Cloud URL | Validasi hanya memakai `.includes('script.google.com')`. | URL palsu lolos validasi JS (saat ini tertahan parsial oleh CSP `connect-src`). | P2 | `index.html:11155, 12307`; Uji `SEC-02`. | Parse dgn `new URL()` dan wajibkan `https://script.google.com/macros/s/...`. |
| `POT-003` | Sampling / `saveNewItem()` & Kalkulator | `saveNewItem()` tidak memanggil `scheduleAutosave()`; `calcNote` diisi setelah `updateStokFisik()`. | Item temuan baru hilang jika tab ditutup sebelum Simpan manual. | P2 | `index.html:6318–6343`, `8425–8427`, `8495–8500`. | Panggil `scheduleAutosave()` di `saveNewItem()` dan set `calcNote` sebelum `updateStokFisik()`. |
| `POT-004` | Gudang / `deleteAccount()` | Hapus gudang hanya lokal di `localStorage`. | Gudang muncul lagi saat `pullAccountsFromCloud()`, membingungkan admin. | P2 | `index.html:3952–3980`. | Ubah label ke "Sembunyikan dari perangkat ini" atau selaraskan alur arsip backend. |
| `POT-005` | Upload Excel & Master / Skala Payload | `confirmAndUploadExcel()` 1 request `90s` tanpa chunking; `getMaster` tanpa paginasi `limit`/`offset`. | Risiko timeout pada ribuan baris Excel; catatan: mode `replace` (`Code.gs:817`) menghapus seluruh sheet sehingga chunking wajib hati-hati. | P2 | `index.html:11699`, `4104, 4391, 7817, 7902`. | Pakai `limit`/`offset` `getMaster`; chunking `upsert` (dan chunk-1 `replace` + chunk 2..N `upsert` jika disetujui). |
| `POT-006` | Auth & Shared Device / `doLogout()` | Token di `localStorage`; `doLogout()` meninggalkan cache sesi & IndexedDB operator sebelumnya. | Pada HP gudang bergantian, operator berikutnya masih dapat melihat draft lokal sebelumnya. | P2 | `index.html:3026, 12354, 12420–12445`. | Sediakan opsi bersihkan cache lokal saat logout setelah konfirmasi sync. |
| `POT-007` | Server HTTP Headers | `server.js` belum mengirim header keamanan standar (`nosniff`, `Referrer-Policy`, `Permissions-Policy`). | Mengurangi lapisan pertahanan browser terhadap MIME sniffing. | P3 | `server.js:1–25`. | Tambah middleware header keamanan HTTP standar di `server.js`. |

### C. UX Improvements (9)

| ID | Halaman/Komponen | Masalah | Dampak | Severity | Bukti | Rekomendasi |
|---|---|---|---|---|---|---|
| `UX-001` | Seluruh Aplikasi / Elemen Klik | 15 `<div onclick>` statis, 3 dinamis, `<th onclick>`, dan `<tr onclick>` tanpa `role="button"`, `tabindex`, atau handler keyboard. | Tidak bisa dioperasikan dengan keyboard maupun Screen Reader (gagal WCAG 2.2 AA). | P1 | `index.html:1800–1886, 2345–2363, 3996, 4155, 6171, 9268, 10372, 10431`; Uji `A11Y-02`. | Gunakan `<button type="button">` semantik atau `role="button" tabindex="0"` + `Enter`/`Space`. |
| `UX-002` | Semua 7 Modal & `#login-overlay` | Tidak ada *focus trap*, pengembalian fokus saat tutup, serta `aria-hidden`/`inert` di latar (`Escape` & `aria-modal` sudah ada di 7 modal; login overlay belum punya `role="dialog"`). | Fokus `Tab` kabur ke belakang dialog modal; screen reader bisa membaca konten latar. | P1 | `index.html:1639, 2335–2557, 12513–12522`; Uji `A11Y-03`. | Tambah *focus trap*, return focus, `aria-hidden` pada latar, tombol tutup `#modal-confirm`, & `role="dialog"` login. |
| `UX-003` | Sampling, Mode Jalan, Laporan, Dasbor | 5 rule `<input>`/`<select>` aktual berukuran `12px–13.5px` (`< 16px`). | Memicu auto-zoom iOS Safari saat input/select difokuskan. | P2 | `index.html:933, 943, 1243, 1302, 6426`; Uji `A11Y-03`. | Naikkan `font-size` semua `<input>` & `<select>` menjadi `>= 16px`. |
| `UX-004` | Tombol Sekunder & Chip Mobile | ~13 kontrol tombol/tab/input interaktif aktual memiliki tinggi `30px–40px` (`< 44px`). | Rawan salah ketuk di perangkat genggam gudang. | P2 | `index.html:430, 889, 932, 943, 954, 1108, 1237, 1257, 1283, 1310, 1320, 1363`. | Naikkan area sentuh minimum kontrol interaktif mobile ke `44×44px`. |
| `UX-005` | Bottom Navigation Mobile (`< 768px`) | Bottom nav hanya 3 tab; `Dasbor` dan `Pengaturan` disembunyikan (`.bnav-rail-only`). | Operator HP tidak punya akses cepat ke Dasbor dari Beranda/nav bawah. | P2 | `index.html:254, 1673–1710, 1800, 2144`. | Tambah tab ke-4 (`Lainnya`) atau buka akses kartu Dasbor konsisten untuk operator. |
| `UX-006` | Formulir & Notifikasi Global | 12 input statis & input dinamis tanpa `<label for>`/`aria-label`; `#toast` & `#offline-banner` tanpa `aria-live`. | Pembaca layar tidak mengumumkan label kontrol dan pesan status/toast. | P2 | `index.html:1634, 1900–2330, 2560, 6403`. | Lengkapi `aria-label` / `<label for>` dan `role="status" aria-live="polite"` di `#toast`. |
| `UX-007` | Upload Excel (`#page-upload`) | Operator bisa mem-parse file penuh sebelum melihat tombol upload disabled. | Operator membuang waktu menunggu worker parsing file yang tidak bisa diunggahnya. | P3 | `index.html:1900–1945, 11651`. | Nonaktifkan/beri penanda khusus admin di dropzone sebelum pemilihan file. |
| `UX-008` | Kebersihan Repositori | Ada 2 gambar sisa di `/public/assets/aistudio/` & versi `README.md` (`v4.51`) tertinggal. | Membesarkan repositori tanpa fungsi di runtime. | P3 | `/public/assets/aistudio/`, `README.md:5`. | Bersihkan aset sisa dan sinkronkan versi `README.md`. |
| `UX-009` | Dark Mode Nav Aktif (`body.dark`) | `.bnav-item.active` memakai `--blue (#3B9BF0)` di atas latar `rgba(59,155,240,.16)` over `#161E2E`. | Rasio kontras `4.42:1`, sedikit di bawah ambang WCAG AA normal `4.5:1`. | P3 | `index.html:67, 203`; Uji `A11Y-01`. | Cerahkan sedikit warna teks aktif dark mode (mis. `#60A5FA` / `#7DD3FC`) agar `>= 4.5:1`. |

### D. Performance Opportunities (5)

| ID | Halaman/Komponen | Masalah | Dampak | Severity | Bukti | Rekomendasi |
|---|---|---|---|---|---|---|
| `PERF-001` | `<head>` / Resource Loading | `xlsx.min.js` (437,2 KB) & `jspdf.min.js` (563,3 KB) dimuat sinkron tanpa `defer`/lazy-load; `exportPdf` (`11790`) berasumsi `window.jspdf` sudah siap. | Memblokir initial render ~1 MB cold / JS parse setiap boot (*LCP NOT TESTED*). | P1 | `index.html:17–18, 11790`. | Jadikan lazy/deferred dengan promise loader + fallback offline yang aman sebelum memanggil `XLSX`/`jsPDF`. |
| `PERF-002` | Dasbor / `dashUpdateFilter()` | Setiap ketukan `#dash-f-search` memicu ulang `dashCollectLoadedRows()`, SVG chart, dan full `innerHTML`. | Risiko lag pengetikan/INP pada riwayat multi-sesi besar (*INP NOT TESTED*). | P2 | `index.html:10047–10785, 10691`. | Debounce input search, cache hasil `dashCollectLoadedRows()`, dan patch parsial blok tabel. |
| `PERF-003` | Arsitektur Monolitik (`index.html`) | Seluruh UI & 10.063 baris JS berada dalam satu file `625,7 KB` dengan `158` `.innerHTML`. | Waktu parse awal lebih berat pada perangkat gudang low-end (*CWV NOT TESTED*). | P2 | `index.html` (`625.710 B`, `12.627` baris). | Evaluasi pemecahan modular/lazy chunks untuk Upload, Dasbor, dan Export. |
| `PERF-004` | Sampling / `renderSamplingList()` | Rebuild penuh daftar kartu saat search/filter pada dataset gudang besar (>500–2.000 baris). | Penurunan responsivitas filter di perangkat seluler (*INP NOT TESTED*). | P2 | `index.html:5980–6500`. | Terapkan pagination bertahap atau virtual list. |
| `PERF-005` | SW `APP_SHELL` & Cache Memori | `APP_SHELL` mem-precache ~1,68 MB di instalasi pertama; cache detail memori tanpa LRU limit. | Penggunaan kuota/jaringan awal lebih besar di sinyal gudang lemah. | P3 | `sw.js:2–14`. | Lazy-cache library ekspor saat pertama digunakan dan batasi entri cache memori. |

### E. Backend Dependencies (4 — *Hanya Dicatat, Tidak Diubah*)

| ID | Lokasi `Code.gs` | Masalah | Dampak | Severity | Bukti | Rekomendasi (Untuk Tim Backend) |
|---|---|---|---|---|---|---|
| `BE-001` | `Code.gs:1488–1551` (`handleListGroupSessions`) | Membaca & meng-unpack `dataJson` seluruh sesi `groupId` dan merekonstruksi `shared` setiap request Riwayat/Dasbor. | Berisiko mendekati batas eksekusi 6 menit Apps Script saat histori ratusan sesi. | P2 | `Code.gs:1511–1547`. | Simpan ringkasan `stats` di kolom terpisah atau sediakan mode `summaryOnly`. |
| `BE-002` | `Code.gs:2340` (`handleSharedFinish`) | Menulis `finalRows` sebagai JSON array tak-terkompresi (bukan format kompak `v2`). | Lebih cepat menyentuh batas `240.000` karakter (`TOO_LARGE`) dibanding sesi solo `v2`. | P2 | `Code.gs:2340` vs `index.html:6906`. | Dukung `packSessionRowsV2` saat `finalRows.length > 350`. |
| `BE-003` | `Code.gs:1166` (`handleSaveSession`) | Membaca ulang `sh.getRange(rowIdx, 4).getValue()` meski `existingRow` sudah dibaca di `1131`. | Tambahan 1 round-trip Sheet API di dalam `ScriptLock`. | P3 | `Code.gs:1131–1133` vs `1166`. | Ambil `requireTag` dari `oldDocObj` yang sudah diparse. |
| `BE-004` | `Code.gs:904–918` (`handleGetMaster`) | Belum menyediakan endpoint metadata versi/timestamp ringkas master per gudang. | Frontend harus menarik master penuh saat memulai STO. | P3 | `Code.gs:904–918`. | Tambah action ringan untuk cek versi/lastUpdated master. |

---

## 14. Priority Matrix

| Prioritas | Dampak Tinggi (Data, Keamanan Server, Core A11y, Initial Load) | Dampak Menengah/Rendah (Hardening, Polish, Skala) |
|---|---|---|
| **Cepat & Berdampak Tinggi (Quick Wins)** | `BUG-002` (5× `unpackSessionRowsClient`), `BUG-001` (`SVG.box`), `BUG-005` (`server.js` stop expose `Code.gs`) | `BUG-008` (`.home-resume-tx`), `POT-002` (strict `new URL`), `POT-003` (`scheduleAutosave`), `UX-003` (`>= 16px` input), `UX-006` (`aria-live`/labels), `UX-009` (`.bnav-item.active` `4.42:1` -> `>= 4.5:1`), `BUG-004` (`startSampling` guard) |
| **Wajib Sprint Inti (Medium Effort)** | `UX-001` (keyboard/button semantics), `UX-002` (modal focus trap & return focus), `PERF-001` (lazy/deferred `xlsx` & `jsPDF` dengan async guard) | `POT-001` (migrasi `onclick` -> `data-*` delegasi), `BUG-006` (4 `fetch()` -> `callApi`), `BUG-009` (`controllerchange` update prompt), `BUG-011` (404 aset + filter `text/html` SW), `PERF-002` (debounce/memoize Dasbor) |
| **Strategis / Lanjutan** | `POT-006` (kebijakan cache shared device saat logout + hapus `'unsafe-inline'`) | `UX-004`/`005` (nav mobile + tap target 44px penuh), `POT-005` (`getMaster` paginasi / safe chunking), `PERF-003`/`004`/`005`, `BE-001`..`BE-004` |

---

## 15. Recommended Improvement Roadmap

1. **Fase 1 — Proteksi Server, Integritas Data >350 Baris & Perbaikan Cepat:**
   Tutup akses publik `/Code.gs` & `/package.json` serta ubah rute aset hilang menjadi 404 di `server.js` (`BUG-005`, `BUG-011`); terapkan `unpackSessionRowsClient()` pada 5 pembaca `dataJson` (`BUG-002`); perbaiki `SVG.box` (`BUG-001`), `.home-resume-tx` (`BUG-008`), dan autosave `saveNewItem()` (`POT-003`).
2. **Fase 2 — Keamanan Atribut, Konsistensi API & Aksesibilitas WCAG 2.2 AA:**
   Pindahkan 15+ handler `onclick` berisiko ke `data-*` + event delegation (`POT-001`), migrasikan 4 raw `fetch()` ke `callApi()` (`BUG-006`), perketat validator `new URL()` (`POT-002`), konversi `<div onclick>` ke `<button>`/ARIA (`UX-001`), tambahkan *focus trap* + return focus modal (`UX-002`), naikkan `<input>`/`<select>` ke `>= 16px` (`UX-003`), rapikan `.bnav-item.active` dark mode (`UX-009`), dan tambah listener `controllerchange` SW (`BUG-009`).
3. **Fase 3 — Optimasi Performa & Pengujian Browser Real-Device:**
   Ubah `xlsx.min.js` & `jspdf.min.js` ke pola `defer`/lazy loader dengan guard (`PERF-001`), debounce/memoize Dasbor (`PERF-002`), virtualisasi daftar sampling (`PERF-004`), dan jalankan uji lengkap Playwright + Lighthouse pada 8 breakpoint (`320px`–`1920px`) untuk menutup seluruh item `NOT TESTED`.
