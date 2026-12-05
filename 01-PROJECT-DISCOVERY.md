# 01 — PROJECT DISCOVERY: RDI-STO PWA Frontend

**Tanggal Audit:** 2026-12-04  
**Lingkup:** Read-only Discovery (Fase 1) terhadap seluruh repositori aplikasi **RDI-STO** (`Warehouse Stock Taking`).  
**Status Prinsip Utama:** Tidak ada perubahan pada kode sumber aplikasi, struktur Google Spreadsheet, Apps Script (`Code.gs`), ataupun kontrak API.

---

## 1. Ringkasan Eksekutif Arsitektur

**RDI-STO** adalah Progressive Web App (PWA) **Single-File Monolithic HTML/CSS/Vanilla JS** (tanpa bundler/framework seperti React, Vue, atau Vite) yang disajikan oleh server Node.js/Express tipis (`server.js`) dan terhubung langsung dari browser ke backend **Google Apps Script Web App (`Code.gs` v3.9)** dengan Google Spreadsheet sebagai basis data utama.

Untuk kemampuan offline dan keandalan operasional di gudang, frontend menggabungkan:
1. **Service Worker (`sw.js`)** dengan cache app-shell statis (`rdi-sto-v4.64-perf-opt`),
2. **IndexedDB (`StoLocalDB`)** + fallback `localStorage` untuk antrean sinkronisasi sesi solo (`pending_sessions`) maupun sesi bersama (`sto_shq_*`), serta
3. **Web Worker (`xlsx-worker.js`)** berbasis `xlsx.min.js` untuk parsing file Excel/CSV di background thread tanpa membekukan UI.

---

## 2. Inventaris Struktur Folder & File Repositori

| File / Direktori | Ukuran Raw | Gzip | Baris | Peran dalam Sistem |
|---|---:|---:|---:|---|
| `/index.html` | 625.710 B (611,0 KB) | 149.331 B (145,8 KB) | 12.627 | Seluruh aplikasi frontend: `<head>` (CSP, lib scripts, `<style>` baris 19–1631), DOM HTML (baris 1632–2561), dan `<script>` utama (baris 2562–12624). |
| `/sw.js` | 2.129 B (2,1 KB) | 824 B (0,8 KB) | 80 | Service Worker PWA: precache 11 aset `APP_SHELL`, strategi Network-First untuk navigasi HTML dan Cache-First + background refresh untuk aset statis. |
| `/manifest.json` | 804 B (0,8 KB) | 308 B (0,3 KB) | 39 | Web App Manifest (`start_url: "/"`, `display: "standalone"`, `orientation: "any"`, 4 ikon). |
| `/xlsx-worker.js` | 7.808 B (7,6 KB) | 2.556 B (2,5 KB) | 204 | Web Worker untuk membaca SheetJS (`xlsx.min.js`), pemetaan alias kolom, sanitasi nilai/tanggal, dan validasi struktur baris upload. |
| `/xlsx.min.js` | 437.168 B (426,9 KB) | 142.216 B (138,9 KB) | 18 | Library SheetJS lokal (bundled) untuk baca/tulis `.xlsx`, `.xls`, `.csv`. |
| `/jspdf.min.js` | 563.280 B (550,1 KB) | 162.759 B (158,9 KB) | 422 | Library jsPDF lokal (bundled) untuk ekspor laporan PDF hasil STO. |
| `/server.js` | 597 B (0,6 KB) | 351 B (0,3 KB) | 25 | Server HTTP Express di port `3000` (`0.0.0.0`), melayani `/sw.js` (`no-cache`), seluruh root via `express.static(__dirname)`, dan fallback `* -> index.html`. |
| `/Code.gs` | 98.765 B (96,5 KB) | 25.787 B (25,2 KB) | 2.424 | Backend Google Apps Script v3.9 (tidak diubah dalam audit ini; dijadikan acuan kontrak API). |
| `/package.json` | 376 B | — | 16 | Dependensi tunggal runtime: `"express": "^4.21.2"`, script `start` & `dev`: `node server.js`. |
| `/metadata.json` | ~200 B | — | — | Metadata applet AI Studio. |
| `/pwa-192x192.png` | 22.543 B (22,0 KB) | — | — | Ikon PWA PNG 192×192 (`any`). |
| `/pwa-512x512.png` | 30.362 B (29,7 KB) | — | — | Ikon PWA PNG 512×512 (`any`). |
| `/pwa-maskable-512x512.png` | 18.867 B (18,4 KB) | — | — | Ikon PWA PNG 512×512 (`maskable`). |
| `/apple-touch-icon.png` | 17.246 B (16,8 KB) | — | — | Ikon iOS Home Screen (`180×180` PNG). |
| `/icon.svg` | 433 B (0,4 KB) | — | 7 | Ikon vektor aplikasi (`image/svg+xml`). |
| `/README.md` | — | — | 308 | Dokumentasi proyek (tertulis v4.51, tertinggal dibanding kode `4.63` / `sw.js` `v4.64`). |
| `/_uji/` | 17 file | — | — | Skrip uji historis Python Playwright (`smoke.py`, `integrasi.py`, `recon.py`), `HASIL-25-Okt.md`, dan tangkapan layar lama `t01..t08`. |
| `/public/assets/aistudio/` | 2 file gambar | — | — | Aset gambar sisa studio (`e7c63212a8901ad3f41de624aa51cd9d_318bc641.jpg`, `image_f87832bf.png`). |
| `/01_UI_UX_AUDIT.md` – `/06_FINAL_RECOMMENDATION.md` | 6 file | — | — | Dokumentasi audit/riset UI-UX terdahulu di root. |

---

## 3. Tech Stack, Entry Point, & Dependencies

- **Bahasa & Framework Frontend:** HTML5 + CSS3 Native (`@media`, CSS Custom Properties, tanpa preprocessor) + Vanilla JavaScript ES2020+ di dalam `/index.html`.
- **Server Runtime:** Node.js (`v22.23.5` terpasang) + `express ^4.21.2` (`bun audit` memverifikasi 67 paket dengan 0 kerentanan tercatat).
- **Library Pihak Ketiga (Bundled Offline):**
  - `xlsx.min.js` (SheetJS) — dimuat secara **synchronous** di `<head>` (`index.html:17`) dan di-`importScripts` di `xlsx-worker.js:11`.
  - `jspdf.min.js` (jsPDF) — dimuat secara **synchronous** di `<head>` (`index.html:18`).
- **Entry Point Aplikasi:**
  1. Browser meminta `/` → `server.js` mengirim `index.html`.
  2. `<head>` memblokir render untuk memuat `xlsx.min.js` + `jspdf.min.js`, lalu mem-parse 1.613 baris CSS dan 10.063 baris JS.
  3. Di akhir `<script>`, inisialisasi memeriksa `appState.auth.token`, memuat `StoLocalDB` (IndexedDB), melakukan sinkronisasi awal (`pullServerConfig`, `pullAccountsFromCloud`, `flushPendingStoSessions`), dan mendaftarkan `/sw.js` saat event `window.load`.

---

## 4. Halaman, Navigasi, & Breakpoints Responsif

### Daftar Halaman (SPA View Switching via `showPage(id)`)
Tidak ada URL routing (`history.pushState` / hash routing); perpindahan halaman dilakukan dengan toggle kelas `.active` pada `.page`:
1. `#page-home` — Beranda Operasional (Hero + Sesi Aktif / Resume + Akses Cepat Gudang + Aktivitas Terakhir + Menu Sekunder)
2. `#page-accounts` — Kelola & Pilih Gudang (`accounts-grid`, buat gudang baru)
3. `#page-sampling` — Halaman Kerja Hitung Stok (Toolbar, 3 tab kerja: **Mode Pilih Item**, **Mode Jalan / Rak (`wk`)**, **Sesi Bersama (`sh`)**, filter/search, kartu item/grup, bilah simpan & selesai)
4. `#page-upload` — Upload Master Data Excel/CSV (Dropzone, Worker parser, tabel pratinjau & validasi, `upsert` vs `replace` khusus admin)
5. `#page-history` — Riwayat & Laporan STO (Filter, kartu/tabel sesi solo & live shared, detail modal, ekspor PDF & Excel)
6. `#page-dashboard` — Dasbor Analitik & Audit (Filter multi-dimensi, kartu KPI, grafik tren SVG interaktif, tabel ringkasan item/grup/lokasi, drill-down)
7. `#page-settings` — Pengaturan (Status Cloud Sync, URL Server, Konfigurasi Toleransi % & Blind Count, Kelola Operator/Admin Users, Audit Log, Dark Mode, Tentang Aplikasi)

### Overlay & Modal
- `#login-overlay` — Layar masuk + konfigurasi awal Cloud URL
- `#modal-settings` — Drawer/menu cepat mobile (Halaman Lainnya, Template, PWA Install)
- `#modal-ios-install` — Panduan instalasi Safari iOS
- `#modal-new-account` — Tambah Sheet Gudang baru
- `#modal-new-item` — Tambah item temuan baru saat hitung STO
- `#modal-session-detail` — Detail lengkap & audit per sesi STO (termasuk tab Ringkasan, Selisih, Semua Item, Export)
- `#modal-confirm` — Dialog konfirmasi custom (pengganti `window.confirm`)
- `#modal-calc` — Kalkulator multi-fungsi + penghitung per kemasan & Multi-Lokasi (`calc-multiloc-rows`)

### Responsive Breakpoints (`<style>`)
- **Mobile-first base (`< 520px` & `< 768px`):** Bottom Navigation Bar tetap (`.bottom-nav`) berisi **3 tab utama** (`Beranda`, `Hitung`, `Riwayat`); tab `Dasbor`, `Gudang`, dan `Pengaturan` memiliki kelas `.bnav-rail-only` dan tersembunyi di `< 768px`.
- **`@media (min-width: 520px)`:** Penyesuaian grid ringkasan/kartu dua kolom di Beranda.
- **`@media (max-width: 767px)`:** Penyesuaian kartu mobile laporan STO (`.mcard`), sembunyikan tabel desktop tertentu, tampilkan `.hdr-mobile-only`.
- **`@media (min-width: 768px)`:** Bottom nav berubah menjadi **Left Navigation Rail** vertikal (`76px`), menampilkan seluruh 6 menu nav termasuk `Dasbor`, `Gudang`, dan `Pengaturan`.
- **`@media (min-width: 1024px)`:** Left Navigation Rail melebar menjadi **Sidebar Desktop penuh** (`224px`–`240px`) dengan label teks penuh; lebar konten maksimum terstruktur.
- **`@media (hover: hover)` & `@media (prefers-reduced-motion: reduce)`:** Penanganan hover khusus perangkat pointer dan pengurangan animasi.

---

## 5. Manajemen State & Persistensi Lokal

### In-Memory State (`appState`, `index.html:2565+`)
- `appState.auth`: `{ token, username, role }`
- `appState.config`: `{ cloudSyncUrl, darkMode, tolerancePercent, blindCount, company }`
- `appState.accounts`: daftar sheet gudang
- `appState.currentAccount`: gudang aktif saat ini
- `appState.sessionId`, `appState.rows`, `appState.docConfig`, `appState.shared` (state polling & antrean Sesi Bersama), `appState.excelData`, `appState.historySessions`, `appState.dash` (state filter/agregasi Dasbor).

### Penyimpanan Browser
1. **`localStorage`:** `sto_auth_token`, `sto_auth_user`, `sto_auth_role`, `sto_cloud_sync_url`, `sto_accounts`, `sto_current_account`, `sto_dark_mode`, `sto_final_sids`, `sto_shq_<sid>`, `sto_shann_<sid>`, cache sesi terbaru.
2. **`IndexedDB` (`StoLocalDB`, versi & store `pending_sessions`):** Menyimpan draft sesi lokal dan antrean sinkronisasi offline untuk di-flush saat koneksi kembali.

---

## 6. Integrasi API Backend (`index.html` ↔ `Code.gs`)

Seluruh komunikasi ke Google Apps Script menggunakan **HTTP `POST`** dengan body JSON (`Content-Type: text/plain;charset=utf-8` via `callApi()` di `index.html:6777` untuk menghindari preflight CORS Apps Script) menuju URL `/exec`.

| Kategori | Action di `Code.gs` | Dipanggil Frontend? | Catatan Integrasi |
|---|---|---|---|
| **Auth** | `login`, `logout` | Ya | Token TTL 24 jam di `_Tokens`; rate limit 5x/5 menit. |
| **Config** | `getConfig`, `adminSaveConfig` | Ya | Mengatur `tolerancePercent`, `blindCount`, `company`, `compactSession`. |
| **Gudang** | `listAccounts`, `createAccount` | Ya | `createAccount` dipanggil lewat raw `fetch()` di 1 jalur (`10996`). |
| **Master** | `getMaster`, `upsertMaster`, `getTemplate`, `validateStructure` | 3 Ya, `validateStructure` Tidak | `getMaster` dipanggil tanpa parameter paginasi `limit`/`offset` walau `Code.gs:912` mendukungnya; validasi Excel di frontend dilakukan lokal via `xlsx-worker.js`. |
| **Sesi Solo** | `save`/`saveSession`, `load`/`loadSession`, `listGroupSessions`, `listActiveSessions`, `deleteDraft`, `getTrend` | Ya kecuali `save` alias & `getTrend` | `saveSession` memakai `encodeSessionDataJson` (`__v:2` tuple jika >350 baris & `compactSession=true`). `Code.gs` men-chunk maksimal `5 × 48.000 = 240.000` karakter. |
| **Sesi Bersama** | `sharedStart`, `sharedList`, `sharedPull`, `sharedPush`, `sharedFinish`, `sharedAbort` | Ya semua | Sync berbasis `eid` unik per hitungan ke sheet `_Counts` dengan urutan `seq` & optimistic concurrency `STALE` check saat `sharedFinish`. |
| **Admin** | `adminListUsers`, `adminAddUser`, `adminSetActive`, `adminDeleteSession`, `adminGetAuditLog` | Ya | `adminAddUser` (`12275`) dan `adminSetActive` (`12291`) memakai raw `fetch()`, melewati guard `callApi()`. |

---

## 7. Alur Data End-to-End Aplikasi

```
[Login Overlay] --POST login--> [Code.gs: _Users / _Tokens] --> token + serverConfig
       │
       ▼
[Home / Gudang] <--POST listAccounts / listActiveSessions-- [_Sessions]
       │
       ├──► [Mode Solo] --POST getMaster--> Load rows --> Hitung (Pilih Item / Mode Jalan / Kalkulator)
       │         │
       │         ├── Autosave (250ms IndexedDB, 1500ms Cloud Queue) --> encodeSessionDataJson(__v:2 >350 rows)
       │         └── Finish ("Selesai") --> Validasi Recount Major Variance --> POST saveSession(status:'final')
       │
       └──► [Sesi Bersama] --POST sharedStart--> Snapshot baseline / live master
                 │
                 ├── Push batch (antrean sto_shq_<sid>) --POST sharedPush--> [_Counts]
                 ├── Polling delta (since=seq) <--POST sharedPull-- [CacheService shseq_ / _Counts]
                 └── Finish --POST sharedFinish(seq, rowAnnotations)--> Rekonstruksi otoritatif server -> status:'final'
                           │
                           ▼
[Riwayat / Dasbor / Export] <--listGroupSessions / loadSession-- Agregasi client-side + PDF (jsPDF) / Excel (SheetJS)
```
