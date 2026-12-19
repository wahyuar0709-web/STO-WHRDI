# AGENT.md — Panduan Rekayasa & Konteks Kode StokCek

Dokumen ini adalah acuan teknis bagi AI coding agent maupun engineer yang memodifikasi repositori **StokCek** (aplikasi Stock Take Opname & Mutasi Gudang PT Rayard Deli Indonesia, frontend **v5.3.0**, backend Google Apps Script **v5.1**).

---

## 1. Alur Kerja Wajib: Bikin → Tes → Review

Setiap perubahan fitur, perbaikan bug, maupun refactoring **wajib** mengikuti siklus **Bikin → Tes → Review** sebelum dinyatakan selesai:

1. **Bikin (Implementasi):**
   - Pahami modul terkait terlebih dahulu; ikuti batasan arsitektur (classic script, delegasi `data-*`, akses `localStorage` via `config.js`, dan error logging via `reportLocalError`).
   - Pastikan perubahan selaras dengan kontrak API `Code.gs`, struktur DOM, dan penyimpanan offline (`StoLocalDB` / `StoMasterCache`).
2. **Tes (Verifikasi Otomatis & Fungsional):**
   - Tambahkan atau perbarui unit test / sanity check di `tests/run.js` untuk setiap logika baru atau bug yang diperbaiki.
   - Jalankan `npm run lint` dan `npm test` hingga **seluruh** tes lulus (0 gagal).
   - Jika menyentuh rute statis atau tampilan, pastikan `npm start` melayani aset tanpa error 404/CSP di konsol.
3. **Review (Audit Mandiri Sebelum Selesai):**
   - Periksa ulang diff/perubahan terhadap checklist wajib:
     - Tidak ada `script-src 'unsafe-inline'`, `<script>`/`<style>` inline, atau `on*=` di HTML maupun template JS.
     - Tidak ada `localStorage.*` langsung di luar `js/core/config.js` dan tidak ada `catch` kosong tanpa `reportLocalError()`.
     - Tidak ada potensi XSS (semua input/data dinamis di-`escapeHtml`), `eval`/`new Function`, atau regresi pada Mode Jalan, Sesi Bersama (`SH`), dan kompresi `__v: 2`.
     - Jika aset statis berubah untuk rilis, pastikan `APP_VERSION` dan `CACHE_NAME` di `sw.js` ikut diperbarui.

---

## 2. Gambaran Arsitektur

- **Frontend:** Vanilla HTML/CSS/JavaScript PWA tanpa bundler (zero-build, classic `<script defer>`).
- **Server lokal / preview:** Node.js + Express (`server.js`) di port `3000` dengan whitelist file publik dan static mount untuk `/styles` dan `/js`.
- **Backend cloud:** Google Apps Script tunggal (`Code.gs`) yang menggunakan Google Sheets sebagai database (`_Sessions`, `_Ringkasan_STO`, `_Hasil_STO`, `_Config`, `_Users`, `_Tokens`, `_AuditLog`, `_Counts`, serta satu sheet master per gudang).
- **Offline-first:** Semua progres STO disimpan di browser lebih dulu (**IndexedDB** `StoLocalDB` + cache master `StoMasterCache`), lalu disinkronkan ke `Code.gs` saat online.

---

## 3. Struktur File & Urutan Eksekusi

### File Utama Aplikasi
- `index.html` — Kerangka markup SPA, CSP ketat, link ke `styles/app.css`, dan daftar `<script defer>`.
- `styles/app.css` — Seluruh stylesheet aplikasi (light/dark tokens, layout responsif mobile bottom-nav <-> desktop rail, modal, dashboard, report).
- `js/core/config.js` — Konstanta (`APP_NAME`, `APP_VERSION`, `DEFAULT_COMPANY`, `CLOUD_URL`), helper `lsGet`/`lsSet`/`lsRemove`/`lsGetJson`, `reportLocalError()`, helper UI/XSS (`escapeHtml`, `showToast`, `renderEmptyState`), aturan toleransi & final SID.
- `js/core/storage.js` — Wrapper IndexedDB (`StoLocalDB`, `StoMasterCache`), serializer `__v: 2` (`compactRowObject`, `encodeSessionDataJson`, `unpackSessionRowsClient`), formatter tanggal/angka (`parseSafeDate`).
- `js/core/api.js` — Wrapper komunikasi HTTP ke `Code.gs` (`fetchJsonTimeout`, `callApi`, serialisasi autosave `saveToCloud`, paginasi + cache `fetchAllMasterRows`).
- `js/core/projection.js` — Proyeksi ledger mutasi harian (`IN`/`OUT`/`MOVE`/`REJECT`), batas `cutOffAt`, `VOID`, dan stok negatif.
- `js/features/sampling.js` — Logika halaman Sampling STO, Validasi Tag (`parseTagTokens`, `findTagConflict`), Mode Hitung (`full`/`random`/`zone`), **Mode Jalan** (`walk*`), **Sesi Bersama** (`SH`, `shFlush`, `shSchedulePoll`), kalkulator (`safeEvalMath`, `calcEquals`, multi-lokasi), evaluasi unit (`classifyVariance`, `evalUnits`, `computeIRA`), autosave & finish.
- `js/features/reports-upload.js` — Import Excel (`xlsx-worker.js` / `xlsx.min.js`), upload master bertahap 350 baris (`confirmAndUploadExcel`), riwayat STO, rincian sesi, audit builder (`buildStoAuditData`), dan export PDF/Excel (`jspdf.min.js`, `xlsx.min.js`).
- `js/features/mutations.js` — Pencatatan mutasi stok harian (`IN`/`OUT`/`MOVE`/`REJECT`), antrean offline `StoLedgerDB`, dan `VOID` mutasi.
- `js/features/dashboard.js` — Dasbor analitik stok (`_dash`), memoization (`dashCollectLoadedRows`, `dashInvalidateMemo`), tren IRA, umur stok, serta filter/export dasbor.
- `js/features/app.js` — `appState` global, manajemen modal & focus lock, navigasi (`showPage`), ringkasan Home, CRUD gudang (`accounts`), pengaturan umum/admin, auth (`doLogin`/`doLogout`), PWA install prompt, dan `initApp()`.
- `js/core/events.js` — **Harus dimuat paling akhir.** Delegasi event CSP-safe (`initEventDelegation`) dan bootstrap `initApp()` (kecuali `window.__RDI_TEST_NO_AUTO_INIT__` bernilai truthy saat pengujian).

### Urutan `<script defer>` di `index.html` (Wajib Dijaga)
1. `xlsx.min.js`
2. `jspdf.min.js`
3. `js/core/config.js`
4. `js/core/storage.js`
5. `js/core/api.js`
6. `js/core/projection.js`
7. `js/features/sampling.js`
8. `js/features/reports-upload.js`
9. `js/features/mutations.js`
10. `js/features/dashboard.js?v=5.3.0-r1`
11. `js/features/app.js`
12. `js/core/events.js`

### File Pendukung, Dokumentasi & Pengujian
- `server.js` — Express server statis & security headers. Saat menambah aset baru di root, daftarkan di `PUBLIC_FILES` agar tidak terkena 404 catch-all.
- `sw.js`, `manifest.json`, `offline.html`, `icon.svg`, `*.png` — Konfigurasi Service Worker & PWA.
- `Code.gs` — Backend Google Apps Script (jangan ubah kontrak aksi/payload tanpa menjaga kompatibilitas frontend).
- `tests/run.js` — Test runner Node tanpa dependency eksternal (`vm` sandbox + static hygiene + IndexedDB mock).
- `docs/` — Dokumentasi terstruktur (`ui-ux/`, `audits/`, `dashboard/`, `archive/`), lihat `docs/README.md`.

---

## 4. Aturan Koding & Keamanan (Wajib)

1. **Classic Script Only (Tanpa ES Module):**
   File di `js/` dijalankan sebagai classic global scripts agar tetap kompatibel penuh dengan `<script defer>` dan static hosting tanpa bundler. **Jangan gunakan** `import` / `export`.
2. **CSP Ketat — Tanpa Inline Script, Inline Style Tag, atau `on*=`:**
   - `index.html` menerapkan `script-src 'self'`.
   - **Jangan** menulis `<script>...</script>` inline, `<style>...</style>` di HTML, maupun atribut `onclick=`, `oninput=`, `onchange=`, `onkeydown=` di HTML atau string template JS.
   - Semua interaksi UI wajib memakai atribut `data-*` (`data-act`, `data-page`, `data-input`, `data-change`, `data-backdrop-act`, `data-enter-act`, `data-enter-focus`, `data-stop-prop`) dan didaftarkan handler-nya di `js/core/events.js`.
3. **Akses `localStorage` Terpusat:**
   - **Jangan** memanggil `localStorage.getItem/setItem/removeItem` secara langsung di luar `js/core/config.js`.
   - Gunakan `lsGet`, `lsSet`, `lsRemove`, dan `lsGetJson`.
4. **Error Observability (Tanpa Silent Catch):**
   - **Jangan** meninggalkan blok `catch (e) {}` kosong di `js/`.
   - Setiap error lokal yang ditangani wajib memanggil `reportLocalError('<context>', err)`.
5. **Keamanan XSS & Evaluasi Ekspresi:**
   - Setiap data dinamis/user/master yang disisipkan ke `innerHTML` wajib dibungkus `escapeHtml(...)`.
   - **Jangan** gunakan `eval()` atau `new Function()`. Kalkulator menggunakan parser rekursif `safeEvalMath()` dengan allowlist karakter ketat.
6. **Pertahankan ID DOM, Class CSS, & Kunci Storage:**
   - Jangan mengganti `id` elemen DOM, nama class CSS, maupun key `sto_*` / database `rdi_sto_local` / `rdi_sto_master` secara sepihak karena terikat antar modul dan data offline pengguna.

---

## 5. Kontrak Data & Logika Bisnis Inti

- **Kunci Agregasi Stok & Mode Jalan:**
  - Baris master menggunakan field standar: `'Material Code'`, `'Material Name'`, `'Spesifikasi'`, `'Tanggal Kedatangan'`, `'Batch'`, `'Lokasi'`, `'Stok Inventory'`, `'Unit'`, `'Supplier'`.
  - Pada **Mode Jalan** (`row.walk === true`) atau laporan terkonsolidasi (`evalUnits`), selisih dihitung **per `Material Code + Batch`** (`gkey(r)`), bukan per rak, agar perpindahan antar rak tidak dihitung sebagai barang hilang.
  - Klasifikasi selisih (`classifyVariance`): `match`, `minor` (≤ toleransi %, default `2%`), `major` (> toleransi %, `needRecount = true`), `unrecorded` (sistem 0, fisik > 0), `criticalShort` (sistem > 0, fisik 0).
  - **IRA** (`computeIRA`): `(match + minor) / counted * 100` (hanya menghitung item yang sudah terisi).
- **Kompresi Sesi Besar (`__v: 2`):**
  - `encodeSessionDataJson(rows, allowV2)` otomatis mengemas array objek menjadi `{ __v: 2, cols, rows }` ketika `allowV2` aktif dan jumlah baris `> 350`, menghapus field redundan (`Stok Inventory` saat `stokSistem` ada, `needRecount: false`, `status: 'pending'` tanpa isi), dan memangkas `null` di akhir tuple. `unpackSessionRowsClient` mendukung format array lama maupun `__v: 2`.
- **Sinkronisasi Master & Upload Bertahap:**
  - `fetchAllMasterRows()` memeriksa signature via `getMasterMeta` terlebih dahulu; jika cocok dengan `StoMasterCache` (IndexedDB), 0 panggilan `getMaster` dilakukan. Jika berbeda, data diambil bertahap (`limit: 800`).
  - `confirmAndUploadExcel()` memecah upload ke chunk **350 baris** (chunk pertama menggunakan mode `replace`/`upsert` pilihan admin, chunk berikutnya `upsert`) lalu memanggil `StoMasterCache.remove(sheetName)`.
- **Memori Dasbor:**
  - Setiap perubahan sesi lokal/penghapusan cache wajib memanggil `dashInvalidateMemo()` agar `dashCollectLoadedRows()` menghitung ulang metrik secara akurat.

---

## 6. Panduan PWA & Rilis

Saat merilis perubahan aset statis (`index.html`, `styles/app.css`, `js/**`, `offline.html`):
1. Naikkan versi di `js/core/config.js` (`APP_VERSION`), `package.json`, dan `#about-app-version` di `index.html`.
2. Naikkan `CACHE_NAME` di `sw.js` (misalnya `'sto-app-v5.0.1'`) dan pastikan setiap file statis baru tercantum di array `APP_SHELL`.
3. Pastikan `sw.js` tetap disajikan dengan `Cache-Control: no-cache, no-store, must-revalidate` di `server.js`.

---

## 7. Verifikasi & Pengujian

Jalankan kedua perintah berikut setiap kali selesai mengubah kode:

```bash
# Cek sintaks Node pada server, service worker, worker, tests, dan seluruh modul js/*
npm run lint

# Jalankan suite pengujian statis (CSP, kebersihan event/localStorage/catch) & logika bisnis (vm sandbox)
npm test
```

Catatan penting:
- `tests/run.js` memverifikasi bahwa **setiap** `data-act`, `data-input`, `data-change`, dan `data-backdrop-act` di `index.html` dan `js/` memiliki `case` di `js/core/events.js`. Jika menambah aksi UI baru di HTML/JS, tambahkan `case`-nya di `events.js` sebelum menjalankan `npm test`.
- Untuk menjalankan server lokal: `npm start` (berjalan di `http://localhost:3000`).
