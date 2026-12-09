# agent.md — Panduan Teknis & Kontrak Rekayasa RDI-STO

Dokumen ini menjadi acuan bagi engineering agent dan maintainer saat mengubah, mengaudit, atau memverifikasi repositori **RDI-STO** (*Warehouse Stock Taking PWA*).

---

## 1. Gambaran Arsitektur

RDI-STO adalah aplikasi PWA offline-first untuk penghitungan stok fisik gudang (*Stock Take Opname / STO*) dengan database **Google Sheets** yang diakses melalui **Google Apps Script Web App (`Code.gs`)**.

- **Frontend (`index.html`, single-file SPA + `xlsx-worker.js`)**: Antarmuka mobile & desktop, penyimpanan lokal **IndexedDB (`StoLocalDB`)** + `localStorage`, Mode Sendiri, Mode Jalan, Sesi Bersama multi-perangkat, export PDF (`jspdf.min.js`) & Excel (`xlsx.min.js` + Web Worker).
- **Backend (`Code.gs` v4.2)**: Satu file Google Apps Script terpadu (`doPost`/`doGet`) yang menangani autentikasi operator/admin, manajemen gudang & master material, draft/final STO, Sesi Bersama (`_Counts`), serta pembentukan tabel laporan siap baca (`_Ringkasan_STO` & `_Hasil_STO`).
- **Host HTTP Opsional (`server.js`)**: Server Express pada port `3000` dengan *explicit route allowlist* untuk menyajikan shell PWA dan membaca variabel lingkungan opsional `STO_CLOUD_URL` lewat `/app-config.json`. **File backend/dokumentasi (`Code.gs`, `package.json`, `server.js`, `.env`, `README.md`, `agent.md`) sengaja diblokir (`404`) dari publik.**
- **Offline Cache (`sw.js`, `manifest.json`)**: Service Worker dengan strategi *Network-First* untuk HTML dan *Cache-First* untuk aset JS/ikon statis (bypass `/app-config.json`).

---

## 2. Peta Berkas Repositori

| Berkas | Peran | Catatan Penting |
|---|---|---|
| `index.html` | Seluruh UI, CSS, dan logika JS frontend | CSP ketat (`script-src 'self' 'unsafe-inline'`, larang `eval`/`unsafe-eval`). |
| `Code.gs` | Backend tunggal Google Apps Script (`v4.2`) | Salin utuh ke editor Apps Script; jangan duplikasi dengan file `.gs` lain. |
| `server.js` | Server Express statis + `/app-config.json` | Hanya boleh menyajikan berkas dalam `PUBLIC_FILES`, `sw.js`, dan `index.html`. |
| `sw.js` | Service Worker PWA offline | **Wajib naikkan `CACHE_NAME`** (`rdi-sto-vX.YY`) setiap kali mengubah aset frontend. |
| `xlsx-worker.js` | Web Worker parsing file `.xlsx`/`.xls`/`.csv` | Dijalankan off-thread saat upload data master besar. |
| `xlsx.min.js`, `jspdf.min.js` | Library vendor SheetJS & jsPDF | Jangan modifikasi manual. |
| `manifest.json`, `metadata.json` | Metadata PWA & AI Studio applet | Jaga keselarasan `name` & `description`. |
| `agents.md`, `agent.md` | Aturan wajib (`Bikin → Tes → Review`) & panduan teknis | Diblokir dari akses publik oleh `server.js` (`404`). |
| `.env.example`, `.gitignore` | Template env & proteksi file sensitif Git | Jangan pernah commit `.env`, kunci rahasia, atau tangkapan layar uji. |

---

## 3. Keamanan & Kebersihan Repositori (Wajib Ditaati)

1. **Zero Hardcoded Secrets & Credentials**:
   - **Jangan** menanam API key, OAuth client secret, token akses, password asli, ID Google Spreadsheet (`docs.google.com/spreadsheets/d/...`), atau email pribadi ke dalam `index.html`, `Code.gs`, `README.md`, maupun skrip lain.
   - Konstanta `CLOUD_URL` (`https://script.google.com/macros/s/.../exec`) **memang sengaja ditanam di `index.html`** agar operator cukup login tanpa konfigurasi URL manual (tetap dilindungi autentikasi token di `Code.gs`; bila diperlukan, `STO_CLOUD_URL` juga dapat dipakai via `server.js` atau menu **Pengaturan → Cloud Sync URL**).
2. **Autentikasi & Otorisasi Server-Side (`Code.gs`)**:
   - Password di-hash **SHA-256 + random salt** di `Code.gs`; tidak pernah disimpan plaintext.
   - Semua action selain `login` wajib memverifikasi token (`verifyToken`, masa berlaku `TOKEN_TTL_MS = 24 jam`).
   - Action sensitif (`admin*`, `upsertMaster`, `createAccount`) wajib memeriksa `auth.role === 'admin'` di server.
   - Fungsi bootstrap `ADMIN_createFirstAdmin()` dan `ADMIN_resetPassword()` wajib tetap memakai sentinel `'GANTI_PASSWORD_INI'` di repositori dan menolak dijalankan sebelum diganti minimal 8 karakter.
3. **Proteksi Input & DOM**:
   - Gunakan `escapeHtml(...)` untuk setiap string dinamis sebelum masuk ke HTML template di `index.html`.
   - Gunakan `sanitizeCell(...)` di `Code.gs` sebelum menulis teks user ke Google Sheets untuk mencegah *formula injection* (`=`, `+`, `-`, `@`).
   - Pertahankan *Content-Security-Policy* pada `index.html` (`unsafe-eval` dilarang).
4. **Static Exposure Boundary (`server.js`)**:
   - Jangan pernah mengganti rute allowlist `PUBLIC_FILES` di `server.js` menjadi `express.static(__dirname)` karena akan mengekspos `Code.gs`, `.env`, `package.json`, dan konfigurasi internal ke publik.

---

## 4. Skema Database Google Sheets

Urutan & kode warna tab dijaga oleh `organizeSpreadsheetLayout(ss)` dan `ADMIN_rapikanSpreadsheet()`:

1. **Tab Laporan (Depan, Hijau)**:
   - `_Ringkasan_STO`: 1 baris per sesi `final` (Tanggal, ID Sesi, Gudang, Perusahaan, Tipe STO, PIC/Peserta, Toleransi, Blind Count, Total, Terhitung, Sesuai, Lebih, Kurang, Hitung Ulang, IRA %, Cut-Off, Status).
   - `_Hasil_STO`: 1 baris per unit penilaian (`evalUnits`) untuk setiap sesi `final`, tersinkron 100% dengan angka di `_Ringkasan_STO` dan diurutkan dari selisih paling kritis di atas.
2. **Tab Master Gudang (Tengah, Biru/Alfabetis)**:
   - 1 sheet per gudang dengan header wajib `MASTER_HEADERS`:
     `Material Code`, `Material Name`, `Spesifikasi`, `Tanggal Kedatangan`, `Batch`, `Lokasi`, `Stok Inventory`, `Unit`, `Supplier`.
   - Kolom kode/teks/tanggal diformat teks `'@'` (tanggal dinormalisasi `'yyyy-MM-dd'`) dan stok diformat `'#,##0.##'`.
3. **Tab Teknis Sistem (Kanan, Abu-abu — masuk `RESERVED_SHEETS`)**:
   - `_Sessions`: Metadata sesi (`status`: `draft` | `shared` | `final` | `aborted`) + `docConfig` + `dataJson` + kolom overflow dinamis `dataJson_2` s.d. `dataJson_60`.
   - `_Counts`: Antrean hitungan *real-time* Sesi Bersama (`status = 'shared'`) per `eid` unik, disertai `seq`, `deleted`, `operator`, dan `tagNo`. Catatan hanya dipindah ke `_Ringkasan_STO`/`_Hasil_STO` saat pembuat/admin menutup sesi via **Selesai STO** (`sharedFinish`).
   - `_Users`, `_Tokens`, `_Config`, `_AuditLog`: Akun & hash, token sesi, pengaturan global (`tolerancePercent`, `blindCount`, `company`, `compactSession`), serta log audit mutasi.

---

## 5. Invarian Logika Bisnis (Jangan Dirubah Sembarangan)

1. **Konsistensi Unit Penilaian (`evalUnits` ↔ `syncReadableSessionOutputs`)**:
   - Pada sesi `walk` / `shared` (`r.walk === true`), baris dengan `Material Code + Batch` yang sama (`rowGroupKeyBackend` di `Code.gs`, `gkey` di `index.html`) dikonsolidasi menjadi **satu unit evaluasi** (menjumlahkan stok sistem & stok fisik lintas lokasi).
   - Semua statistik UI, laporan PDF/Excel, `_Ringkasan_STO`, dan `_Hasil_STO` **harus** menghasilkan angka Total, Sudah Dihitung, Sesuai, Lebih, Kurang, Hitung Ulang, dan IRA yang identik.
2. **Kapasitas Data & Kompresi (`__v: 2`)**:
   - Batas aman 1 sel Google Sheets adalah `< 50.000` karakter (`SHEET_CELL_CHUNK = 48000`).
   - Untuk sesi `> 350` baris, `packSessionRowsV2` (`Code.gs`) dan `encodeSessionDataJson(..., true)` (`index.html`) mengompresi payload menjadi format `{ __v: 2, cols, rows }` dengan pengurutan kolom berdasarkan frekuensi dan pemangkasan `null` ekor.
   - Kapasitas multi-kolom saat ini hingga **`DATAJSON_MAX_CHUNKS = 60`** (**`2.880.000` karakter**). Nilai `DATAJSON_MAX_CHARS` di `Code.gs` dan `index.html` harus selalu sama.
   - Operasi finalisasi / payload besar (`status === 'final'` atau `> 150 KB`) dan `listActiveSessions` memakai timeout klien lebih panjang (`90 detik` / `30 detik`) untuk mengantisipasi *cold start* Apps Script dan gudang besar (> 6.500 baris).
3. **Resiliensi Offline & Pembersihan Draft Lokal**:
   - Semua ketikan disimpan ke `StoLocalDB` (IndexedDB) terlebih dahulu sebelum sinkron jaringan (`ScriptLock` 10 dtk di `Code.gs`).
   - Sesi `final` bersifat **permanen/immutable** (`handleSaveSession` mengabaikan draft terlambat yang datang setelah `final`).
   - Saat memuat status live (`homeLoadLiveSessions`) atau mem-flush antrean (`flushPendingStoSessions`), sisa draft lokal yang sudah tidak ada di server (`rec.synced === true`), gudang yatim, atau draft kosong `0` hitungan > 12 jam otomatis dibersihkan agar tidak menjadi entri hantu di Beranda.

---

## 6. Alur Wajib Setiap Perubahan: Bikin → Tes → Review

Setiap perubahan fitur, perbaikan bug, maupun pembaruan konfigurasi **wajib** melewati 3 tahap berurutan berikut sebelum dinyatakan selesai:

### Tahap 1 — Bikin (Implementasi Terarah)
1. **Pahami konteks & invarian**: Periksa bagian terkait di `index.html`, `Code.gs`, `server.js`, dan skema Google Sheets (Bagian 4 & 5) agar perubahan tidak merusak kontrak frontend ↔ backend.
2. **Perubahan minimal & aman**: Terapkan perubahan secara rapi, jaga proteksi input/DOM (`escapeHtml`, `sanitizeCell`), jangan menyisipkan API key/password/token/ID sheet, dan jaga keselarasan konstanta antar `Code.gs` dan `index.html` (pertahankan `CLOUD_URL` tertanam di `index.html`).
3. **Sinkronkan aset pendukung**: Naikkan `CACHE_NAME` di `sw.js` bila mengubah `index.html`/`xlsx-worker.js`, atau naikkan `BACKEND_VERSION` dan riwayat header di `Code.gs` bila mengubah backend.

### Tahap 2 — Tes (Verifikasi Teknis & Fungsional)
1. **Lint & Build**: Jalankan `npm run lint` (`node --check server.js`) dan `npm run build` — keduanya wajib lulus tanpa galat.
2. **Validasi Sintaks Menyeluruh**: Uji parse menggunakan Node `vm.Script` pada `Code.gs`, seluruh blok `<script>` inline di `index.html`, `sw.js`, `server.js`, dan `xlsx-worker.js` (karena `node --check server.js` tidak memeriksa Apps Script maupun `<script>` di dalam HTML).
3. **Uji Fungsional / Data Nyata**:
   - Jika menyentuh `packSessionRowsV2` / `splitDataJson` / `readDataJson` / `unpackSessionRows`, jalankan uji *round-trip* minimal **6.500+ baris** untuk memverifikasi kompresi, panjang chunk, dan keutuhan data.
   - Pastikan logika perhitungan `evalUnits`, varians, dan alur offline `StoLocalDB` tetap konsisten antara UI, PDF/Excel, dan backend.

### Tahap 3 — Review (Audit Kualitas, Keamanan, & Kesiapan Rilis)
1. **Review Perubahan (*Diff & Edge-Case Check*)**: Tinjau kembali seluruh perubahan untuk memastikan tidak ada regresi, status macet, *race condition*, atau kode mati/sisa uji yang tertinggal.
2. **Audit Keamanan & Privasi**: Pastikan tidak ada API key, password, token, email pribadi, atau ID spreadsheet yang tertanam di kode maupun ikut tercommit (`git status` / pemindaian pola rahasia), sementara `CLOUD_URL` `/exec` di `index.html` tetap utuh.
3. **Checklist Deploy**: Jika `Code.gs` ikut berubah, sertakan pengingat eksplisit kepada pengguna untuk melakukan **Deploy → Manage deployments → Edit → Version: New version → Deploy** di Google Apps Script (jangan buat *New deployment* baru agar URL `/exec` tetap sama).

