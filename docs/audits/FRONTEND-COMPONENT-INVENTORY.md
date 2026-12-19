# FRONTEND COMPONENT INVENTORY — RDI-STO PWA (Verified Multi-Angle)

Dokumen ini memetakan komponen UI, modul fungsional, layanan sinkronisasi/storage, worker, dan endpoint server beserta status audit yang telah diuji ulang dari aspek kode, CSS cascade, aksesibilitas, keamanan, dan operasional lapangan.

**Legenda Status Audit:**
- `PASS` — Berfungsi sesuai desain tanpa cacat fungsional atau aksesibilitas kritikal.
- `PARTIAL / ISSUE` — Berfungsi dengan baik secara umum, namun memiliki bug minor/sedang, celah aksesibilitas, atau risiko skala.
- `FAIL` — Memiliki bug fungsional terkonfirmasi (`P1`/`P2`) atau cacat keamanan/aksesibilitas yang perlu perbaikan prioritas.

---

## 1. Shell Aplikasi, Server & PWA Assets

| Komponen / Modul | File & Baris | Fungsi Utama | Status Audit | Catatan Audit Multi-Sudut Pandang |
|---|---|---|---|---|
| Express Static & SPA Fallback | `server.js:1–25` | Sajikan aset statis, `/sw.js` `no-cache`, fallback `* -> index.html`. | `FAIL` | `express.static(__dirname)` mengekspos `/Code.gs` (`200 OK`, 98,8 KB) & `/package.json` (`BUG-005`). Fallback `*` merespons `200 text/html` untuk `/favicon.ico` & path 404 (`BUG-011`). |
| Web App Manifest | `manifest.json:1–39` | Metadata PWA (`id:"/"`, `start_url:"/"`, `standalone`, 4 ikon). | `PASS` | Seluruh ikon tersedia fisik dan merespons HTTP `200`. |
| Service Worker | `sw.js:1–80` | Precache 11 aset `APP_SHELL` (`rdi-sto-v4.64-perf-opt`), Network-First HTML, Cache-First aset. | `PARTIAL / ISSUE` | Langsung `skipWaiting()` + `clients.claim()` tanpa prompt reload di tab aktif (`BUG-009`), dan tidak menyaring `text/html` pada cache aset (`BUG-011`). |
| SW Registration & Install UI | `index.html:12533–12622` | Tangkap `beforeinstallprompt`, panduan iOS, daftar `/sw.js`. | `PARTIAL / ISSUE` | Belum ada listener `controllerchange` untuk menyegarkan halaman saat SW baru aktif (`BUG-009`). |
| Head & Resource Loading | `index.html:1–18` | Meta PWA, CSP `<meta>`, favicon SVG, `<script src="xlsx.min.js">`, `<script src="jspdf.min.js">`. | `PARTIAL / ISSUE` | Render-blocking ~1,0 MB JS saat cold/warm boot (`PERF-001`); catatan: `exportPdf()` (`11790`) mengakses `window.jspdf` tanpa guard sehingga men-defer butuh async loader guard. CSP masih pakai `'unsafe-inline'`. |
| CSS Design Tokens & Dark Mode | `index.html:19–90, 476–491, 766–767, 994–995` | Variabel Light & `body.dark`, tombol, badge, kontras. | `PARTIAL / ISSUE` | **Terkoreksi pasca uji ulang:** tombol/badge utama `body.dark` memakai override teks gelap `#061220`/`#052016` sehingga LULUS WCAG 2.2 AA (`6.40:1`–`8.92:1`). Hanya `.bnav-item.active` di dark mode yang `4.42:1` (`UX-009`). |

---

## 2. Navigasi, Overlay & Modal

| Komponen / Modul | File & Baris | Fungsi Utama | Status Audit | Catatan Audit Multi-Sudut Pandang |
|---|---|---|---|---|
| Offline Banner & Toast | `index.html:1633–1635, 2560` | Status offline tetap (`#offline-banner`) & notifikasi `#toast`. | `PARTIAL / ISSUE` | Belum memiliki `role="status"` / `role="alert"` dan `aria-live` (`UX-006`). |
| Login Overlay | `index.html:1639–1672` & `12304–12532` | Login user/password, token `localStorage`, URL Apps Script ditanam (`CLOUD_URL` `2808`). | `PARTIAL / ISSUE` | Tombol `#login-change-server` (`1667`) terkunci `hidden` permanen meski `toggleLoginServer()` ada (`BUG-007`); URL validation lemah (`POT-002`); overlay login belum memakai `role="dialog"`/`aria-modal` (`UX-002`). |
| Bottom Nav / Rail / Sidebar | `index.html:1673–1710` & `235–305` | 3 tab mobile (`<768px`), rail (`768px`), sidebar (`1024px`). | `PARTIAL / ISSUE` | Operator mobile tidak punya akses langsung ke `Dasbor` dan `Pengaturan` di `.bottom-nav` (`UX-005`). |
| Semua 7 Modal (`#modal-*`) | `index.html:2335–2557, 12513–12522` | Menu Cepat, iOS Guide, Tambah Gudang, Item Baru, Detail Sesi, Konfirmasi, Kalkulator. | `PARTIAL / ISSUE` | **Terkoreksi:** seluruh 7 modal SUDAH memiliki `role="dialog"`, `aria-modal="true"`, dan penutupan dengan `Escape`. Masih kurang *focus trap*, return focus, serta `aria-hidden` latar (`UX-002`). |
| Router `showPage()` & App Info | `index.html:2720–2760` | Switch `.page.active`, `applyAppInfo()`, `const SVG`. | `FAIL` | `const SVG` kekurangan `box` (`BUG-001`); `applyAppInfo()` men-query 3 ID mati aman-guarded (`BUG-010`); `APP_VERSION` (`4.63`) tidak sinkron dgn `sw.js` (`v4.64`). |

---

## 3. Halaman Operasional & Layanan Inti

| Halaman / Komponen | File & Baris | Fungsi Utama | Status Audit | Catatan Audit Multi-Sudut Pandang |
|---|---|---|---|---|
| **Beranda (`#page-home`)** | `index.html:1720–1854` & `3200–3850` | Hero, `renderHomeResumeSlot`, monitor live, gudang cepat, aktivitas terakhir, menu admin. | `FAIL` | 3 titik `JSON.parse(dataJson)` gagal parse `v2` (`BUG-002`); `.home-resume-main` vs `.home-resume-tx` (`BUG-008`); dead query `#home-accounts-chip-op` (`BUG-010`); `<div onclick>` (`UX-001`). |
| **Gudang (`#page-accounts`)** | `index.html:1855–1895` & `3851–4040` | Daftar gudang, pilih aktif, tambah sheet, hapus lokal. | `PARTIAL / ISSUE` | `saveNewAccount()` pakai raw `fetch()` (`BUG-006`); `<div class="acc-tile" onclick>` (`UX-001`); `deleteAccount()` lokal ter-restore saat sync cloud (`POT-004`). |
| **Upload Excel (`#page-upload`)** | `index.html:1896–1945` & `11250–11723` | Dropzone, Worker parsing, preview gap, `upsert`/`replace` (admin). | `PARTIAL / ISSUE` | Single-request 90s tanpa chunking (`POT-005`, catatan: mode `replace` di `Code.gs:817` menghapus sheet sehingga chunking butuh strategi khusus); operator bisa mem-parse file sebelum tahu upload disabled (`UX-007`). |
| **Web Worker (`xlsx-worker.js`)** | `xlsx-worker.js:1–204` | Parsing SheetJS & validasi struktur off-main-thread. | `PASS` | Stabil, menangani tanggal & angka stok dengan aman. |
| **Sampling — Setup & Pilih Item** | `index.html:1946–2120` & `4041–6760` | Setup mode, resume, list item/grup, input qty/tag, `addNewBatchForGroup`, `saveNewItem`. | `PARTIAL / ISSUE` | `startSampling()` (`4317`) tanpa guard `event` (risiko hanya jika non-click, `BUG-004`); `saveNewItem()` tidak autosave (`POT-003`); `#smp-reason-*` `12.5px` + `.smp-qtagrow input` `13.5px` (`UX-003`); `<div class="smp-group-head" onclick>` (`UX-001`); full DOM render saat filter (`PERF-004`). |
| **Sampling — Mode Jalan (`wk`)** | `index.html:5420–5979` | Entri cepat per scan/ketik kode & batch chip. | `PARTIAL / ISSUE` | `.wk-tag-edit input` `12px` (`UX-003`) & `34px` tinggi (`UX-004`). |
| **Sampling — Sesi Bersama (`sh`)** | `index.html:7400–8210` | Start/join multi-HP, offline queue `sto_shq_*`, delta pull `seq`, finish/abort. | `PARTIAL / ISSUE` | Logika concurrency solid; tombol list (`7552`) masih memakai `onclick` string interpolation (`POT-001`). |
| **Kalkulator & Multi-Lokasi** | `index.html:2478–2559` & `8211–8820` | Kalkulator kemasan + penjumlahan multi-rak. | `PARTIAL / ISSUE` | `calcNote` diisi setelah `updateStokFisik()` (`POT-003`); input baris dinamis tanpa `aria-label` unik (`UX-006`). |
| **Riwayat & Detail (`#page-history`)** | `index.html:2121–2185, 2455–2464` & `4480–4860, 8821–9390` | Daftar sesi, `openSessionDetail()`, `renderStoAuditReport()`, Export PDF/Excel. | `FAIL` | `SVG.box` undefined (`BUG-001`); `openSessionDetail()` (`4737`) gagal parse `v2` (`BUG-002`); `homeJoinSharedSession` di `4566, 4609` interpolasi `s.sheetName` ke `onclick` (`POT-001`); `<th onclick>` non-keyboard (`UX-001`). |
| **Dasbor (`#page-dashboard`)** | `index.html:2186–2240` & `9391–10820` | Agregasi lintas sesi, filter, grafik SVG tren, tabel & drill-down. | `FAIL` | `dashReadLocalSessionsForWarehouse()` (`9455`) gagal parse `v2` (`BUG-002`); full sync rebuild di tiap ketukan search (`PERF-002`); input `13px` (`UX-003`); tombol baris `30px` (`UX-004`); `<tr onclick>`/`<th onclick>` (`UX-001`). |
| **Pengaturan & Admin** | `index.html:2241–2335` & `10821–12445` | Config server, operator users, audit log, logout. | `PARTIAL / ISSUE` | 3 pemanggilan raw `fetch()` (`BUG-006`); `saveCloudSyncUrl()` cek lemah (`POT-002`); `doLogout()` sisakan cache offline lokal (`POT-006`); `#dark-mode-toggle` tanpa label terkait (`UX-006`). |
| **Layer API & `StoLocalDB`** | `index.html:2627–3199` & `6761–7400` | `callApi()`, `encodeSessionDataJson()`, `unpackSessionRowsClient()`, `StoLocalDB`. | `PASS` | Wrapper & IndexedDB queue teruji solid (sudah dipakai benar di `4859`, `4908`, `7061`), hanya belum dipakai konsisten oleh pemanggil di Beranda/Detail/Dasbor & 4 `fetch()`. |
