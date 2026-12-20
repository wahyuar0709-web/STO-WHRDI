# DATA_CONTRACT.md — Kamus Data, Skema Penyimpanan & Kontrak API StokCek

| Atribut | Keterangan |
|---|---|
| **Produk** | **StokCek** (`v5.3.0` frontend · `Code.gs` `v5.1` backend) |
| **Status Dokumen** | *Living Data Contract (Baseline)* — disusun langsung dari kode sumber aktual |
| **Tanggal Pembaruan** | 19 Desember 2026 |
| **Acuan Terkait** | [`PRD.md`](PRD.md) · [`../AGENT.md`](../AGENT.md) · [`../Code.gs`](../Code.gs) · [`../js/core/storage.js`](../js/core/storage.js) · [`../js/core/api.js`](../js/core/api.js) |

> **Tujuan Dokumen:** Menjadi satu sumber kebenaran (*single source of truth*) untuk format kolom Excel master, skema tab Google Sheets, penyimpanan offline di HP (IndexedDB & `localStorage`), protokol kompresi sesi `__v: 2`, serta kontrak aksi HTTP ke `Code.gs`.

---

## 1. Ringkasan Aliran Data & Batas Sistem

```text
Excel/CSV (Admin)
  └─▶ xlsx-worker.js (chunk 350 baris) ─▶ upsertMaster (Code.gs) ─▶ Sheet Master Gudang
                                                                          │
HP Operator (PWA Offline-first)                                           ▼
  ├─ IndexedDB (4 DB lokal: sesi, master, ledger mutasi, shared) ◀── getMaster (limit 800)
  ├─ localStorage (19+ kunci sto_* via config.js)
  └─▶ POST JSON ke Code.gs (timeout 15 dtk / 90 dtk final)
        ├─ READ_ACTIONS (tanpa kunci global)
        └─ WRITE actions (LockService timeout 10 dtk)
              └─▶ Google Sheets (_Sessions, _Counts, _Ringkasan_STO, _Hasil_STO, _Mutasi, ...)
```

| Konstanta / Batas Teknis | Nilai Aktual di Kode | Sumber |
|---|---:|---|
| Timeout request klien normal (`CLOUD_TIMEOUT_MS`) | `15.000 ms` (15 dtk) | `js/core/api.js` |
| Timeout kirim sesi `final` / payload `> 150.000` byte | `90.000 ms` (90 dtk) | `js/core/api.js` |
| Timeout kunci global `LockService` (`LOCK_TIMEOUT_MS`) | `10.000 ms` (10 dtk) | `Code.gs` |
| Ukuran paginasi tarik master (`getMaster`) | Default `800` baris (clamp `100–2000`) | `js/core/api.js` |
| Ukuran chunk upload Excel (`confirmAndUploadExcel`) | `350` baris per request | `js/features/reports-upload.js` |
| Batas push batch mutasi (`MUT_MAX_PUSH`) | `100` catatan per request | `Code.gs` |
| Batas push batch Sesi Bersama (`SH_MAX_PUSH`) | `100` catatan per request | `Code.gs` |
| Ambang aktif kompresi tuple `__v: 2` | `> 350` baris | `js/core/storage.js` |
| Ukuran 1 sel Google Sheets (`SHEET_CELL_CHUNK`) | `48.000` karakter | `Code.gs` |
| Maksimal chunk `dataJson` (`DATAJSON_MAX_CHUNKS`) | `60` kolom (`dataJson` + `dataJson_2..60`) | `Code.gs` |
| Kapasitas maksimal `dataJson` (`DATAJSON_MAX_CHARS`) | `2.880.000` karakter | `Code.gs` |
| Masa berlaku token login (`TOKEN_TTL_MS`) | `24 jam` | `Code.gs` |
| Cache token (`TOKEN_CACHE_TTL_SEC`) | `1.800 dtk` (30 menit) | `Code.gs` |
| Cache Sesi Bersama (`SH_CACHE_TTL`) | `21.600 dtk` (6 jam) | `Code.gs` |
| Lockout salah login | `5` percobaan → kunci `300 dtk` (5 menit) | `Code.gs` |
| URL cloud diizinkan (`isValidGasUrl`) | Wajib `https://` host `script.google.com` / `script.googleusercontent.com` path `/macros/*` | `js/core/config.js` |

---

## 2. Kamus Data Master Excel/CSV & Aturan Validasi Upload

Header standar di backend (`MASTER_HEADERS` di `Code.gs`) berjumlah **10 kolom**, sedangkan kolom wajib saat validasi impor standar (`UPLOAD_REQUIRED_COLS` di `js/features/reports-upload.js`) berjumlah **4 kolom** (`Material Code`, `Material Name`, `Stok Inventory`, `Unit`).

> **Alasan Bisnis (Disengaja — Jangan Diubah Menjadi Wajib):** Pada alur **Mode Hitung Buta (*Blind Count*)** dan STO lapangan, file Excel master dipakai sebagai **database referensi barang** (kode, nama, spesifikasi jika ada, jumlah sistem, dan satuan). **`Batch` (serta `Lokasi` dan `Tanggal Kedatangan`) sengaja opsional** saat impor karena identitas batch dan rak aktual **diisi langsung oleh operator dari kondisi fisik barang di lapangan**.

| Nama Kolom (Persis) | Wajib? | Tipe / Normalisasi Saat Impor | Catatan Validasi & Lapangan |
|---|:---:|---|---|
| `Material Code` | **Wajib** | String (di-*trim*) | Tidak boleh kosong. Bagian dari kunci unik komposit & `gkey(r)` |
| `Material Name` | **Wajib** | String | Tidak boleh kosong |
| `Stok Inventory` | **Wajib** | Number (mendukung format lokal via `parseLocaleNumberString`) | Harus angka dan `>= 0`. Nilai `0` ditandai sebagai peringatan (`zeroRows`) |
| `Unit` | **Wajib** | String (di-*trim*) | Tidak boleh kosong. Nilai angka/dimensi (misal `450`, `10000m`) otomatis memunculkan peringatan non-pemblokir di preview upload (`ambiguousUnitRows`) |
| `Spesifikasi` | Opsional | String | Boleh kosong; dirangkum di `missingSpekRows` (sangat membantu identifikasi visual barang di lapangan) |
| `Kategori` | Opsional | String (di-*trim*) | Dipakai untuk filter analitik dashboard & laporan |
| `Tanggal Kedatangan` | Opsional | ISO `YYYY-MM-DD` via `parseSafeDate()` | Mendukung serial Excel, timestamp, `DD/MM/YYYY`, `YYYY-MM-DD`. Bila tidak valid, dikosongkan dan dicatat di `invalidDateRows` |
| `Batch` | Opsional | String (di-*trim*) | Sengaja opsional saat impor — **ditambahkan operator dari fisik barang saat STO aktual di lapangan**. Bagian dari kunci agregasi stok `Material Code + Batch` |
| `Lokasi` | Opsional | String (di-*trim*) | Sengaja opsional saat impor — dapat diisi operator saat hitung STO di lapangan |
| `Supplier` | Opsional | String | Boleh kosong; dirangkum di `missingSupRows` |

### 2.1 Aturan Impor Bertahap & Sanitasi
- **Mode file mentah (`raw`):** bila salah satu dari 4 kolom wajib tidak ditemukan di baris header, file masuk ke alur *Smart Import* pemetaan kolom (bukan ditolak mentah).
- **Deteksi baris header:** `detectHeaderRowIndex(candAoa)` otomatis mencari baris header di sheet pertama yang berisi data.
- **Chunking upload:** file dipecah per **350 baris**. Chunk pertama menggunakan mode pilihan admin (`replace` atau `upsert`), chunk berikutnya otomatis **`upsert`**. Setelah selesai, `StoMasterCache.remove(sheetName)` dipanggil.
- **Deteksi duplikat:** kombinasi `Material Code + Batch + Lokasi` (lowercase) dicatat di `dupRows` untuk ditinjau admin.
- **Proteksi formula injection (`sanitizeExcelCell`):** string yang diawali `=`, `+`, `-`, `@`, atau karakter kontrol `\t`/`\r`/`\n` otomatis diberi awalan tanda petik tunggal (`'`).
- **Sanitasi ekspor PDF (`sanitizePdfText`):** karakter Unicode non-Latin-1 (panah `→`, dash `–`/`—`, bullet `•`, kutip keriting, elipsis `…`, centang/silang) dikonversi ke padanan ASCII aman agar `jsPDF` tidak menampilkan karakter rusak.

### 2.2 Aturan Satuan Ambigu (`isAmbiguousUnit`)
Fungsi `isAmbiguousUnit(unit)` di `js/core/config.js` menganggap kolom `Unit` ambigu apabila:
```js
/^\d/.test(u) || (u.length > 8 && /\d/.test(u))
```
Contoh nyata: `450`, `10000m`, `0.8x19x200`. Saat tampil di UI, nilai ini **tidak boleh** ditempel langsung di belakang angka stok; wajib dipisahkan dengan label `Satuan: <nilai>`.

---

## 3. Skema Google Sheets (`Code.gs`)

Seluruh sheet sistem dilindungi dari akses/modifikasi langsung lewat nama sheet gudang (`RESERVED_SHEET_ERROR` → kode `FORBIDDEN`).

### 3.1 Ringkasan Tab Spreadsheet
| Nama Sheet | Kelompok | Fungsi |
|---|---|---|
| `_Ringkasan_STO` | Laporan (paling depan) | Rekap siap baca 1 baris per sesi STO selesai |
| `_Hasil_STO` | Laporan (paling depan) | Detail siap baca per unit evaluasi (100% sinkron dengan `_Ringkasan_STO`, diurutkan dari selisih kritis ke sesuai) |
| `<Nama Gudang>` | Master (tengah, alfabetis) | Data master stok per gudang (mengikuti `MASTER_HEADERS`) |
| `_Sessions` | Sistem (paling kanan) | Status sesi STO (`draft`/`shared`/`final`/`aborted`), `docConfig`, dan payload `dataJson` terpecah |
| `_Counts` | Sistem (paling kanan) | Log hitungan atomik tiap HP pada **Sesi Bersama** (1 baris = 1 `eid`) |
| `_Periods` | Sistem (paling kanan) | Periode pembukuan mutasi harian (`OPEN`/`CLOSED`) per gudang |
| `_Mutasi` | Sistem (paling kanan) | Transaksi mutasi stok harian aktif (`IN`/`OUT`/`MOVE`/`REJECT`) & status `VOID` |
| `_Mutasi_Arsip` | Sistem (paling kanan) | Arsip mutasi dari periode yang telah ditutup |
| `_Config` | Sistem (paling kanan) | Konfigurasi global (`tol`, `blindCount`, `enforceRequireTag`, nama perusahaan) |
| `_Users` | Sistem (paling kanan) | Akun pengguna (`passwordHash` SHA-256 + `salt`, `role`, `active`) |
| `_Tokens` | Sistem (paling kanan) | Token login aktif (TTL 24 jam) |
| `_AuditLog` | Sistem (paling kanan) | Jejak audit aksi admin & perubahan konfigurasi/sesi |

### 3.2 Kolom Setiap Sheet Sistem

- **`_Ringkasan_STO` (`SUMMARY_HEADERS` — 17 kolom):**
  `Tanggal Selesai`, `ID Sesi`, `Gudang`, `Perusahaan`, `Tipe STO`, `PIC / Peserta`, `Toleransi (%)`, `Blind Count`, `Total Item`, `Sudah Dihitung`, `Sesuai`, `Lebih`, `Kurang`, `Perlu Hitung Ulang`, `IRA (%)`, `Waktu Cut-Off`, `Status`

- **`_Hasil_STO` (`RESULTS_HEADERS` — 23 kolom):**
  `Tanggal Selesai`, `ID Sesi`, `Gudang`, `Tipe STO`, `PIC Sesi`, `Material Code`, `Material Name`, `Spesifikasi`, `Supplier`, `Batch`, `Lokasi`, `Unit`, `Stok Sistem`, `Stok Fisik`, `Selisih`, `Selisih (%)`, `Status`, `Perlu Hitung Ulang`, `Alasan Selisih`, `No Tag STO`, `Dihitung Oleh`, `Waktu Hitung`, `Catatan`
  - Label `Status` di sheet laporan: `'Sesuai'` (`match`), `'Selisih Minor'` (`minor`), `'Selisih Mayor (Hitung Ulang)'` (`major`), `'Tidak Tercatat'` (`unrecorded`), `'Stok Hilang (Kritis)'` (`criticalShort`).

- **`_Sessions` (`SESSION_HEADERS` — 11 kolom inti + kolom overflow dinamis):**
  `sessionId`, `sheetName`, `status`, `docConfig`, `dataJson`, `operator`, `groupId`, `area`, `samplingType`, `cloudSynced`, `updatedAt`, `dataJson_2`, `dataJson_3`, `dataJson_4`, `dataJson_5` *(dan dinamis hingga `dataJson_60` bila diperlukan)*

- **`_Counts` (`COUNT_HEADERS` — 17 kolom):**
  `eid`, `sessionId`, `seq`, `code`, `name`, `spek`, `unit`, `supplier`, `batch`, `lokasi`, `qty`, `note`, `isNew`, `deleted`, `operator`, `updatedAt`, `tagNo`
  - Retensi otomatis berbatas saat `_Counts > 500` baris: catatan dari sesi `final`/`aborted` berusia `> 2 hari` dibersihkan bertahap (maks 150 baris per eksekusi). Baris `aborted` di `_Sessions` dibersihkan setelah `7 hari`.

- **`_Periods` (`PERIOD_HEADERS` — 8 kolom):**
  `periodId`, `sheetName`, `status`, `openedAt`, `openedBy`, `closedAt`, `closedBy`, `closeReason`

- **`_Mutasi` (`MUTATION_HEADERS` — 23 kolom):**
  `mutId`, `periodId`, `sheetName`, `type`, `code`, `name`, `spek`, `unit`, `kategori`, `batch`, `fromLokasi`, `toLokasi`, `qty`, `refNo`, `reason`, `note`, `status`, `createdAt`, `createdBy`, `effectiveAt`, `voidedAt`, `voidedBy`, `voidReason`

- **`_Config` (`CONFIG_HEADERS` — 4 kolom):**
  `key`, `value`, `updatedAt`, `updatedBy`

- **`_Users` (`USER_HEADERS` — 6 kolom):**
  `username`, `passwordHash`, `salt`, `role`, `active`, `createdAt`

- **`_Tokens` (`TOKEN_HEADERS` — 4 kolom):**
  `token`, `username`, `role`, `createdAt`

- **`_AuditLog` (`AUDIT_HEADERS` — 6 kolom):**
  `timestamp`, `actor`, `role`, `action`, `target`, `summary`

---

## 4. Penyimpanan Lokal Browser (Offline-First)

### 4.1 IndexedDB (`js/core/storage.js` — 4 Database)

| Nama Database | Versi | Object Store | `keyPath` | Isi & Fungsi |
|---|---:|---|---|---|
| `rdi_sto_local` (`StoLocalDB`) | `1` | `sessions` | `sessionId` | Backup progres sesi STO di HP (`synced`, `rev`, baris hitungan) agar aman saat offline/HP mati |
| `rdi_sto_master` (`StoMasterCache`) | `1` | `masters` | `sheetName` | Cache data master gudang lengkap + signature metadata (hemat kuota & panggilan `getMaster`) |
| `rdi_sto_ledger` (`StoLedgerDB`) | `2` | `mutasiQueue` | `mutId` | Antrean mutasi harian offline yang belum terkirim |
| | | `mutasiCache` | `sheetName` | Cache riwayat mutasi gudang untuk tampilan & proyeksi cepat |
| | | `periods` | `sheetName` | Cache status periode aktif per gudang |
| | | `mappingPresets` | `presetId` | Preset pemetaan kolom *Smart Importer* Excel |
| | | `mutasiRejected` | `mutId` | Mutasi yang ditolak server untuk ditinjau/diperbaiki admin |
| `rdi_sto_shared` (`StoSharedDB`) | `1` | `sharedKv` | `key` | Antrean push & anotasi **Sesi Bersama** (migrasi otomatis dari kunci lama `sto_shq_*` dan `sto_shann_*`) |

### 4.2 `localStorage` (Akses Wajib via `js/core/config.js`)
Dilarang mengakses `localStorage.*` langsung di luar `js/core/config.js` (gunakan `lsGet`, `lsSet`, `lsRemove`, `lsGetJson`).

| Kunci | Fungsi |
|---|---|
| `sto_auth_token`, `sto_auth_username`, `sto_auth_role`, `sto_username` | Sesi login & identitas operator aktif |
| `sto_cloud_sync_url` | URL `/exec` deployment Google Apps Script |
| `sto_company`, `sto_accounts`, `sto_current_account` | Nama perusahaan, daftar gudang, & gudang terpilih |
| `sto_tolerance_percent`, `sto_blind_count`, `sto_enforce_require_tag` | Pengaturan aturan STO hasil sinkron server |
| `sto_session_id`, `sto_final_sid`, `sto_final_sids` | Penanda sesi aktif & riwayat ID sesi yang sudah selesai |
| `sto_walk_mode`, `sto_walk_lok`, `sto_walk_guided_lok` | Preferensi **Mode Jalan** & lokasi rak terakhir |
| `sto_dark_mode`, `sto_dev` | Tema tampilan & mode diagnostik/pengembangan |
| `sto_mut_last_loc_<sheetName>` *(dinamis)* | Lokasi terakhir pada form mutasi harian per gudang |
| `sto_shq_*`, `sto_shann_*` *(legacy)* | Dimigrasi otomatis ke IndexedDB `rdi_sto_shared` |

---

## 5. Protokol Kompresi Sesi Besar (`__v: 2`)

Saat `encodeSessionDataJson(enrichedRows, allowV2)` dipanggil dengan `allowV2 = true` dan jumlah baris `> 350`, format JSON diubah dari array objek menjadi format tuple padat:

```json
{
  "__v": 2,
  "cols": ["Material Code", "Material Name", "stokSistem", "stokFisik", "Batch", "Lokasi", "..."],
  "rows": [
    ["RDI-01-001", "Basic white 25", 100, 98, "261029", "C8"],
    ["RDI-01-002", "Beige No.2", 50]
  ]
}
```

**Aturan kompresi (`compactRowObject`):**
1. Kolom diurutkan berdasarkan **frekuensi kemunculan tertinggi** agar nilai yang sering kosong berada di belakang dan bisa dipangkas (*trailing `null` trimming*).
2. `'Stok Inventory'` dihapus jika `stokSistem` sudah ada.
3. Nilai `undefined`, `null`, dan string kosong `''` dihapus.
4. `needRecount: false` dihapus (default dianggap `false`).
5. `status: 'pending'` dihapus jika `stokFisik` belum terisi.
6. `stokSistem` selalu dinormalisasi menjadi angka (default `0`).
7. **Kompatibilitas mundur:** `unpackSessionRowsClient` (klien) dan pembaca di `Code.gs` membaca baik array objek lama (`v1`) maupun objek `{ __v: 2, cols, rows }`.
8. **Pemecahan sel (`SHEET_CELL_CHUNK`):** string JSON hasil akhir dipecah per `48.000` karakter ke kolom `dataJson`, `dataJson_2`, ..., hingga maksimal `60` kolom (`2.880.000` karakter).

---

## 6. Kontrak API Backend (`Code.gs` `doPost`)

Semua komunikasi menggunakan **`POST`** JSON ke URL `/exec` dengan field umum `{ action, token, ...params }` (kecuali `login` yang tidak membutuhkan `token`). Respons selalu berbentuk `{ ok: boolean, ... }`.

### 6.1 Auth, Konfigurasi & Admin User
| `action` | Tipe | Akses | Fungsi Singkat |
|---|---|---|---|
| `login` | Tulis *(tanpa token)* | Publik | Verifikasi SHA-256+salt, cek lockout 5×/5 mnt, buat token 24 jam |
| `logout` | Tulis | Login | Hapus token aktif & bersihkan cache token |
| `getConfig` | Baca | Login | Ambil toleransi, `blindCount`, `enforceRequireTag`, perusahaan |
| `adminSaveConfig` | Tulis (Lock) | **Admin** | Simpan konfigurasi global ke `_Config` & tulis `_AuditLog` |
| `adminListUsers` | Baca | **Admin** | Daftar akun di `_Users` (tanpa mengembalikan hash/salt sensitif) |
| `adminAddUser` | Tulis (Lock) | **Admin** | Tambah akun baru (`operator` / `admin`) |
| `adminSetActive` | Tulis (Lock) | **Admin** | Aktifkan/nonaktifkan akun |
| `adminResetUserPassword` | Tulis (Lock) | **Admin** | Reset password akun |
| `adminGetAuditLog` | Baca | **Admin** | Baca log `_AuditLog` |

### 6.2 Gudang & Master Data
| `action` | Tipe | Akses | Fungsi Singkat |
|---|---|---|---|
| `listAccounts` | Baca | Login | Daftar sheet gudang (sheet sistem `_...` disaring otomatis) |
| `createAccount` | Tulis (Lock) | **Admin** | Buat sheet master gudang baru |
| `getTemplate` | Baca | Login | Kembalikan header template `MASTER_HEADERS` |
| `validateStructure` | Baca | Login | Cek kelengkapan struktur kolom sheet master |
| `getMasterMeta` | Baca | Login | Kembalikan signature/metadata master untuk cek cache `StoMasterCache` |
| `getMaster` | Baca | Login | Tarik data master berpaginasi (`offset`, `limit`) |
| `upsertMaster` | Tulis (Lock) | **Admin** | Simpan/perbarui batch upload master (mode `replace` atau `upsert`) |

### 6.3 Sesi STO & Riwayat
| `action` | Tipe | Akses | Fungsi Singkat |
|---|---|---|---|
| `save` / `saveSession` | Tulis (Lock) | Login | Simpan progres `draft`/`final` ke `_Sessions`; bila `final`, bangun `_Ringkasan_STO` & `_Hasil_STO`. Menegakkan `TAG_REQUIRED` & `TAG_DUPLICATE` bila aktif |
| `load` / `loadSession` | Baca | Login | Muat satu sesi; draft milik operator lain dibatasi untuk **Admin** (`FORBIDDEN`) |
| `listGroupSessions` | Baca | Login | Daftar riwayat sesi terkelompok |
| `listActiveSessions` | Baca | Login | Daftar sesi aktif (`draft`/`shared`) untuk banner Lanjutkan/Gabung |
| `getTrend` | Baca | Login | Data tren IRA historis untuk dashboard |
| `deleteDraft` | Tulis (Lock) | Pemilik / Admin | Batalkan draft (hanya status `draft`; `final` ditolak `BAD_STATE`) |
| `adminDeleteSession` | Tulis (Lock) | **Admin** | Hapus sesi beserta baris terkait di `_Ringkasan_STO`, `_Hasil_STO`, `_Counts` |

### 6.4 Sesi Bersama (`SH` — Multi-HP)
| `action` | Tipe | Akses | Fungsi Singkat |
|---|---|---|---|
| `sharedStart` | Tulis (Lock) | Login | Mulai sesi bersama baru (1 sesi aktif per gudang) |
| `sharedList` | Baca | Login | Cek daftar sesi bersama aktif |
| `sharedPull` | Baca | Login | Tarik delta hitungan dari `_Counts` memakai `seq` + overlap `40` (ringan via `CacheService`) |
| `sharedPush` | Tulis (Lock) | Login | Kirim maks `100` catatan atomik (`eid` unik) per request; tiap operator hanya mengubah miliknya |
| `sharedReady` | Tulis (Lock) | Login | Tandai kesiapan/sinkronisasi peserta sebelum sesi ditutup |
| `sharedFinish` | Tulis (Lock) | **Admin** | Rekonstruksi hasil final otoritatif dari Master + `_Counts` ke `_Sessions`, `_Ringkasan_STO`, `_Hasil_STO`; menolak dengan `STALE` bila `body.seq < maxSeq` |
| `sharedAbort` | Tulis (Lock) | Pembuat / Admin | Tutup paksa sesi bersama tanpa hasil & hapus catatannya di `_Counts` |

### 6.5 Mutasi Harian & Periode Buku
| `action` | Tipe | Akses | Fungsi Singkat |
|---|---|---|---|
| `listPeriods` | Baca | Login | Daftar periode mutasi per gudang (`OPEN`/`CLOSED`) |
| `closePeriod` | Tulis (Lock) | **Admin** | Tutup periode berjalan, arsipkan ke `_Mutasi_Arsip`, buka periode baru |
| `listMutations` | Baca | Login | Ambil daftar mutasi harian gudang |
| `getMutationSummary` | Baca | Login | Ringkasan akumulasi mutasi untuk proyeksi stok |
| `pushMutations` | Tulis (Lock) | **Admin** | Push maks `100` mutasi (`IN`/`OUT`/`MOVE`/`REJECT`) ke `_Mutasi` (ditegakkan di `ADMIN_ONLY_ACTIONS`) |
| `voidMutation` | Tulis (Lock) | **Admin** | Batalkan transaksi mutasi dengan alasan `voidReason` (ditegakkan di `ADMIN_ONLY_ACTIONS`; cek kepemilikan & blokir STO aktif tetap dipertahankan) |

---

## 7. Kode Error Standar API

| `code` | Penyebab | Penanganan Standar di Klien |
|---|---|---|
| `AUTH_EXPIRED` | Token kosong, tidak dikenal, atau lewat 24 jam | Hapus `sto_auth_token`, tampilkan modal login, **jangan** hapus data lokal offline |
| `FORBIDDEN` | Role tidak cukup, bukan pemilik draft/mutasi, atau akses sheet sistem | Tampilkan pesan penolakan akses; tidak di-retry |
| `BUSY` (`retry: true`) | `LockService` sibuk `> 10 dtk` karena banyak HP menulis bersamaan | Coba ulang otomatis di siklus antrean berikutnya |
| `NOT_FOUND` | `sessionId` / `mutId` tidak ditemukan | Beri info pengguna & segarkan daftar |
| `BAD_STATE` | Operasi tidak sesuai status (misal hapus sesi yang sudah `final`) | Tolak aksi & segarkan status |
| `SESSION_CLOSED` | Sesi bersama sudah ditutup/selesai saat HP mencoba pull/push | Hentikan polling & arahkan ke layar hasil |
| `STALE` | Pada `sharedFinish`, masih ada hitungan lebih baru (`body.seq < maxSeq`) | Tarik ulang hitungan (`sharedPull`) lalu coba selesaikan kembali |
| `TOO_LARGE` | Ukuran `dataJson` melebihi `DATAJSON_MAX_CHARS` (`2.880.000` char) | Beri tahu admin untuk memecah gudang / bersihkan sesi |
| `TAG_REQUIRED` | Kebijakan wajib Tag STO aktif namun item dihitung tanpa `tagNo` | Blokir simpan final & sorot item yang kurang tag |
| `TAG_DUPLICATE` | `tagNo` sama dipakai lebih dari sekali dalam satu sesi | Blokir simpan final & tampilkan nomor tag konflik |

---

## 8. Aturan Tanggal & *Blind Count*
- **Parsing tanggal aman (`parseSafeDate`):** mencegah `"Invalid Date"` dengan mengenali angka serial Excel (`20000–80000`), epoch detik/ms, `YYYY-MM-DD`, `DD/MM/YYYY` (dengan deteksi bulan vs tanggal), serta string lokal. String kosong/`-`/`Invalid Date` selalu mengembalikan `null`.
- **Blind Count (`isBlindLiveSession`):** untuk non-admin pada sesi `draft`/`shared` saat `blindCount` aktif, stok sistem dan selisih disembunyikan baik di respons backend maupun tampilan klien.

---

## 9. Status Penyelesaian Audit Dokumen & Kode

Seluruh 5 temuan ketidaksesuaian dari audit awal kini **sudah dirapikan**:

1. **Hak akses `sharedFinish`:** `README.md` & `PRD.md` sudah diselaraskan menjadi **khusus Admin** sesuai `Code.gs`.
2. **Kolom wajib Master Excel:** `README.md` sudah diperbarui menjadi **4 kolom wajib** (`Material Code`, `Material Name`, `Stok Inventory`, `Unit`) dan **6 kolom opsional** termasuk `Kategori` & `Lokasi`.
3. **Batas `dataJson`:** `README.md` & `PRD.md` sudah diperbarui menjadi **overflow dinamis hingga 60 kolom (`2.880.000` karakter)**.
4. **Role `pushMutations` & `voidMutation`:** keduanya sudah ditambahkan ke `ADMIN_ONLY_ACTIONS` di `Code.gs` sehingga pembatasan Admin berlaku di server (`doPost`) sekaligus di UI.
5. **Validasi peringatan nilai `Unit` ambigu:** `ambiguousUnitRows` sudah ditambahkan di `js/features/reports-upload.js` dan `xlsx-worker.js` sebagai peringatan non-pemblokir beserta sorotan di tabel preview upload.
