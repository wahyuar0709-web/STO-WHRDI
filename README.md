# RDI-STO — Warehouse Stock Taking

Aplikasi web (PWA) untuk **stock opname (STO) gudang** PT Rayard Deli Indonesia. Operator menghitung stok fisik di HP, aplikasi membandingkannya dengan stok sistem, lalu menghasilkan **IRA** (Inventory Record Accuracy) dan laporan PDF/Excel. Data disimpan di Google Sheets lewat Google Apps Script (GAS), tanpa server berbayar.

- **Versi aplikasi:** 4.47 (`APP_VERSION`, cache service worker `rdi-sto-v4.47`)
- **Versi backend:** Code.gs v3.4 (Sesi Bersama sudah digabung, tanpa SharedSync.gs terpisah)
- **Bahasa antarmuka:** Indonesia
- **Cocok untuk:** gudang material/spare part dengan kode, batch, dan lokasi rak

---

## Daftar isi

1. [Fitur utama](#1-fitur-utama)
2. [Cara kerja singkat](#2-cara-kerja-singkat)
3. [Arsitektur dan struktur file](#3-arsitektur-dan-struktur-file)
4. [Instalasi dan deploy](#4-instalasi-dan-deploy)
5. [Format data master](#5-format-data-master-excel)
6. [Panduan pemakaian](#6-panduan-pemakaian)
7. [Aturan perhitungan selisih dan IRA](#7-aturan-perhitungan-selisih-dan-ira)
8. [Mode Jalan](#8-mode-jalan)
9. [Sesi Bersama (banyak HP)](#9-sesi-bersama-banyak-hp)
10. [Offline dan keamanan data](#10-offline-dan-keamanan-data)
11. [Keamanan dan akun](#11-keamanan-dan-akun)
12. [Referensi backend](#12-referensi-backend-api)
13. [Batas dan keterbatasan](#13-batas-dan-keterbatasan)
14. [Pengujian](#14-pengujian)
15. [Pemecahan masalah](#15-pemecahan-masalah)
16. [Riwayat versi](#16-riwayat-versi-ringkas)

---

## 1. Fitur utama

| Area | Fitur |
|---|---|
| **Akun dan gudang** | Login dengan token, peran *admin* dan *operator*, banyak gudang (satu sheet per gudang), kelola operator oleh admin |
| **Data master** | Unggah Excel (.xlsx) ke sheet gudang, validasi kolom wajib, unduh template |
| **Sampling STO** | Hitung penuh (*full count*) atau sampel acak (persentase), toleransi selisih yang bisa diatur, **mode hitung buta** (stok sistem disembunyikan) |
| **Input cepat** | Input stok fisik langsung di baris, Enter lompat ke item belum terisi, peringatan desimal untuk satuan bulat (PCS, BOX, dst.) |
| **Kalkulator** | Kalkulator standar, hitung per kemasan (isi × jumlah + sisa), pecah per lokasi (multi lokasi) |
| **Mode Jalan** | Alur operator berjalan di rak: pilih item, pilih/isi batch, isi lokasi, isi qty. Selisih dihitung per kode+batch |
| **Sesi Bersama** | Beberapa HP menghitung gudang yang sama, hasil digabung otomatis |
| **Hasil dan laporan** | IRA, daftar selisih, export **PDF** dan **Excel**, riwayat sesi per gudang |
| **Offline** | Progres dicadangkan di IndexedDB, antrian kirim otomatis saat sinyal kembali |
| **Tampilan** | Tema biru langit, mode malam, navigasi bawah, animasi ringan (mati otomatis bila HP diatur "kurangi gerakan") |

## 2. Cara kerja singkat

```
Admin unggah master (Excel) ──► Sheet gudang di Google Sheets
                                      │
Operator Mulai STO ──► aplikasi memuat master ──► hitung fisik di HP
                                      │                     │
                        autosave lokal (IndexedDB)    autosave ke server (GAS)
                                      │                     │
                                      └──────► Selesai STO ─┴─► IRA + PDF/Excel + Riwayat
```

1. Master stok (kode, nama, batch, lokasi, stok sistem, unit) ada di Google Sheets.
2. Saat STO dimulai, aplikasi mengunduh master ke HP. Setiap baris punya `stokSistem` (dari master) dan `stokFisik` (hasil hitung).
3. Selisih = fisik − sistem, diklasifikasi menurut toleransi (lihat bagian 7).
4. Progres tersimpan terus-menerus. Saat selesai, sesi ditutup dan hasilnya bisa diekspor.

## 3. Arsitektur dan struktur file

**Frontend:** satu halaman HTML (PWA) tanpa framework, JavaScript murni. **Backend:** Google Apps Script yang dipasang pada spreadsheet. **Penyimpanan:** Google Sheets (server) dan IndexedDB/localStorage (HP).

```
STO-WHRDI/
├── index.html            Aplikasi utama (UI, logika STO, Mode Jalan, Sesi Bersama)
├── sw.js                 Service worker (cache offline, nama cache = versi)
├── manifest.json         Manifest PWA (nama, ikon, warna)
├── icon.svg              Ikon aplikasi
├── session-manager.js    Modul pendukung: pemulihan sesi, autosave, kerja offline
├── network-manager.js    Modul pendukung: status koneksi, pesan error jaringan, retry
├── progress-tracker.js   Modul pendukung: metrik kinerja (item per jam, akurasi, hitung ulang)
├── ui-guidance.js        Modul pendukung: panduan dalam aplikasi dan checklist sebelum STO
├── jspdf.min.js          Library export PDF (lokal, tanpa CDN)
├── xlsx.min.js           Library baca/tulis Excel (lokal, tanpa CDN)
└── _uji/                 Skrip dan bukti pengujian (Playwright, hasil uji, tangkapan layar)
```

**Backend (dipasang di Apps Script, bukan di repo GitHub Pages):**

```
Code.gs         Backend utama v3.2: login, master, sesi, riwayat, admin
SharedSync.gs   Modul Sesi Bersama v3.3 (file terpisah di proyek yang sama)
```

**Sheet yang dibuat otomatis di spreadsheet:**

| Sheet | Isi |
|---|---|
| *(nama gudang)* | Data master satu gudang (satu sheet = satu gudang) |
| `_Sessions` | Sesi STO: status, operator, data hasil (`dataJson`), waktu |
| `_Users` | Akun: username, hash password, salt, peran, aktif |
| `_Tokens` | Token login aktif (berlaku 24 jam) |
| `_Config` | Cadangan konfigurasi |
| `_Counts` | Catatan hitungan Sesi Bersama (satu baris per operator+kode+batch+lokasi) |

## 4. Instalasi dan deploy

### 4.1 Backend (Google Apps Script)

1. **Salin spreadsheet** yang akan dipakai sebagai staging dulu, jangan langsung ke data produksi.
2. Buka **Extensions → Apps Script**.
3. Tempel isi `Code.gs` ke file utama. Tambahkan **file baru** `SharedSync.gs` lalu tempel isinya.
4. Pada `Code.gs`, pastikan tiga perubahan Sesi Bersama sudah ada:
   - `READ_ACTIONS` memuat `'sharedList'` dan `'sharedPull'`.
   - Pada `switch` di `doPost`, bagian `default:` berbunyi `result = handleSharedAction(action, body, auth) || { ok: false, error: 'Unknown action: ' + action };`
   - `BACKEND_VERSION = '3.3'`.
5. **Buat admin pertama:** ubah password di fungsi `ADMIN_createFirstAdmin()`, jangan pakai nilai bawaan. Pilih fungsi itu di dropdown lalu **Run**.
6. **Deploy → New deployment → Web app.** *Execute as:* Me, *Who has access:* Anyone. Salin URL `/exec`.
7. Untuk memperbarui versi nanti: **Deploy → Manage deployments → Edit → Version: New version**. URL `/exec` tidak berubah. Jangan pilih "New deployment" lagi.
8. (Disarankan) Pasang trigger harian untuk `cleanupExpiredTokens()`.
9. Jalankan `CEK_ukuranDataJson()` sekali untuk melihat 5 sesi terbesar (View → Logs).

### 4.2 Frontend (GitHub Pages atau hosting statis)

1. Unggah seluruh isi repo ke GitHub, lalu aktifkan **Settings → Pages** (branch `main`, root).
2. Buka URL Pages di HP, login dengan akun dari langkah 4.1.
3. Di **Pengaturan**, isi **Cloud Sync URL** dengan URL `/exec` dari backend (atau ubah konstanta `CLOUD_URL` di `index.html`).
4. Pasang ke layar utama (menu browser → *Add to Home screen*) agar berjalan seperti aplikasi.

### 4.3 Memperbarui aplikasi

1. Ganti `index.html` dan `sw.js` (dan file lain bila berubah), lalu commit.
2. Nama cache di `sw.js` (`rdi-sto-vX.YY`) harus naik tiap rilis supaya HP mengambil versi baru.
3. Bila backend berubah, deploy versi baru di Apps Script (langkah 4.1 nomor 7).

## 5. Format data master (Excel)

Header sheet gudang (urutan dan nama persis seperti ini):

| Kolom | Wajib | Keterangan |
|---|:--:|---|
| `Material Code` | ✔ | Kode material |
| `Material Name` | ✔ | Nama material |
| `Spesifikasi` |  | Spesifikasi/ukuran |
| `Tanggal Kedatangan` |  | Tanggal barang datang |
| `Batch` |  | Nomor batch (boleh kosong) |
| `Lokasi` | ✔ | Lokasi/rak |
| `Stok Inventory` | ✔ | Stok sistem, **angka** |
| `Unit` | ✔ | Satuan (PCS, KG, LBR, dst.) |
| `Supplier` |  | Pemasok |

- Satu baris = satu kombinasi kode + batch + lokasi. Kode yang sama dengan batch atau lokasi berbeda ditulis sebagai baris terpisah.
- Template bisa diunduh dari menu **Upload**. Unggahan divalidasi: kolom wajib tidak boleh kosong dan stok harus angka.
- Sel yang diawali `=`, `+`, `-`, atau `@` diberi tanda petik otomatis untuk mencegah injeksi rumus.

## 6. Panduan pemakaian

### 6.1 Operator

1. **Login** dengan akun dari admin.
2. **Pilih gudang** di menu Gudang. Gudang baru dibuat lewat *Kelola Gudang*.
3. Buka **Sampling STO**, pilih mode (*Semua Item* atau *Sample Acak*), tekan **Mulai STO**.
4. **Isi stok fisik** pada tiap baris. Pakai ikon kalkulator bila hitungan berupa kemasan atau tersebar di beberapa lokasi.
5. Perhatikan penanda warna: **hijau** sesuai, **biru** dalam toleransi, **oranye/kuning** perlu hitung ulang atau tidak tercatat, **merah** stok hilang total. Item "Perlu Hitung Ulang" sebaiknya dihitung ulang sebelum selesai.
6. Tekan **Selesai STO**, periksa ringkasan di dialog, lalu konfirmasi.
7. Dari layar hasil, **Export PDF** atau **Export Excel**.

Bila ada barang yang ditemukan tetapi tidak ada di master:
- **Kode sudah ada, batch/lokasi baru:** tambah lewat *Tambah Batch Baru* (alur biasa) atau langsung di Mode Jalan.
- **Kode belum pernah ada:** *Tambah Item Baru (belum ada di master)*.

### 6.2 Admin

- **Upload master** per gudang dan unduh template.
- **Kelola operator:** tambah user, aktif/nonaktifkan akun (admin aktif terakhir tidak bisa dinonaktifkan).
- **Hapus sesi** siapa pun (termasuk yang sedang berjalan atau sesi bersama yang macet).
- **Riwayat:** lihat dan ekspor sesi lama per gudang.
- **Pengaturan umum:** nama perusahaan, toleransi selisih (%), **mode hitung buta**.

### 6.3 Mode hitung buta

Bila diaktifkan di Pengaturan, **stok sistem disembunyikan** dari operator. Status hanya tampil sebagai "Tercatat" atau "Perlu Hitung Ulang", tanpa angka selisih, sehingga operator tidak bisa menebak angka sistem.

## 7. Aturan perhitungan selisih dan IRA

**Klasifikasi satu unit penilaian** (toleransi bawaan **2%**, bisa diubah di Pengaturan):

| Kondisi | Status | Perlu hitung ulang |
|---|---|:--:|
| Sistem 0, fisik > 0 | Stok Tak Tercatat | Ya |
| Sistem > 0, fisik 0 | Stok Hilang Total | Ya |
| Fisik = sistem | Sesuai | Tidak |
| \|selisih\| / \|sistem\| ≤ toleransi | Dalam Toleransi | Tidak |
| \|selisih\| / \|sistem\| > toleransi | Perlu Hitung Ulang | Ya |

**IRA** = (jumlah unit *Sesuai* + *Dalam Toleransi*) ÷ jumlah unit yang sudah dihitung × 100. Item yang belum dihitung tidak masuk pembagi. Bila belum ada yang dihitung, IRA tampil "–", bukan 100%.

**Unit penilaian:**
- **Alur biasa:** satu baris master = satu unit.
- **Mode Jalan dan Sesi Bersama:** satu **kode+batch** = satu unit. Fisik adalah jumlah semua lokasi, sistem adalah jumlah stok sistem semua lokasi. Lokasi yang ada di master tetapi tidak ditemukan dihitung 0.

> Sesi lama (alur biasa) tidak berubah hasilnya. Hanya baris yang disentuh Mode Jalan yang dinilai per kode+batch.

## 8. Mode Jalan

Dirancang untuk operator yang **berjalan menyusuri rak** dan mencatat apa yang ditemukan, bukan menelusuri daftar master.

1. **Pilih item:** cari dengan kode, nama, atau spesifikasi.
2. **Batch:** pilih chip batch yang ada di master, atau ketik batch baru. Item yang hanya punya satu batch terisi otomatis.
3. **Lokasi:** isi lokasi temuan. Lokasi terakhir diingat sehingga di rak yang sama tidak perlu mengetik ulang.
4. **Qty fisik:** isi lalu Enter atau **Simpan & item berikutnya**.

Perilaku penting:
- Lokasi atau batch yang tidak ada di master otomatis menjadi **baris temuan baru** (stok sistem 0).
- Mengisi lokasi yang sama dua kali **menambah** hitungan sebelumnya (mis. dua palet) dan dicatat di catatan hitung.
- **Log hasil** menampilkan tiap kode+batch beserta rincian per lokasi, total fisik, stok sistem (kecuali mode buta), dan status. Qty bisa diedit langsung, ✕ mengosongkan hitungan (atau menghapus baris bila itu temuan baru).
- Tombol **Belum ditemukan** menampilkan daftar kode+batch yang belum dicatat. Mengetuknya mengisi form otomatis.
- Di PDF dan Excel, status tiap baris mengikuti total kode+batch. Selisih per baris tetap mentah, total kode+batch dicatat di kolom cara hitung.

## 9. Sesi Bersama (banyak HP)

Untuk gudang yang dihitung oleh **2 HP atau lebih secara bersamaan**. Cocok untuk 2–8 HP dengan kuota Apps Script gratis; lebih dari itu bisa melambat.

### 9.1 Alur

1. Operator pertama menekan **Mulai / Gabung Sesi Bersama** di layar Sampling STO.
2. Operator lain membuka layar yang sama dan menekan **Gabung** pada banner "Sesi bersama sedang berjalan".
3. Semua HP memakai Mode Jalan dan menghitung bebas, kapan saja dan di mana saja.
4. **Pembuat sesi atau admin** menekan **Selesai STO**. Hasil gabungan semua operator tersimpan sebagai satu laporan (IRA, PDF, Excel, riwayat). HP lain otomatis berpindah ke layar hasil.

### 9.2 Prinsip teknis

- **Catatan, bukan sesi.** Tiap hitungan = satu catatan (kode+batch+lokasi+qty+operator). Setiap HP hanya menambah atau mengubah catatannya sendiri, jadi dua HP tidak pernah saling menimpa.
- **ID catatan deterministik.** Operator yang sama pada kode+batch+lokasi yang sama selalu memakai ID yang sama, sehingga tidak terjadi dobel walau aplikasi dibuka ulang atau HP diganti.
- **Digabung otomatis.** Layar dibangun ulang dari master + semua catatan. Hitungan operator berbeda di lokasi sama dijumlahkan, dan rincian per operator ditulis di catatan hitung.
- **Polling bertingkat.** Tiap HP menarik hanya perubahan baru: 5 dtk (1–3 HP aktif), 8 dtk (4–5 HP), 10 dtk (6+ HP). Bila tidak ada perubahan, server menjawab tanpa membaca sheet.
- **Penulisan aman.** Aksi tulis diantre oleh `LockService`. Pembacaan tumpang tindih (40 nomor urut terakhir dibaca ulang) agar tidak ada catatan terlewat.
- **Bar sesi** di atas layar menampilkan operator aktif dan status sinkron: ✓ tersinkron, ⏳ menunggu kirim, ⚠ offline.

### 9.3 Aturan dan batasan

- Satu gudang hanya punya **satu** sesi bersama aktif. Menekan tombol saat sesi sudah ada otomatis bergabung.
- Edit qty di log berarti **total** di lokasi itu. Bagian operator lain tidak ikut berubah. Bila total yang diketik lebih kecil dari hitungan operator lain, bagian Anda menjadi 0 dan muncul pemberitahuan.
- ✕ hanya menghapus hitungan **milik sendiri**.
- Hitungan HP lain yang **belum terkirim** saat sesi ditutup tidak ikut. Pastikan semua HP berstatus ✓ Tersinkron sebelum menekan Selesai (dialog Selesai menampilkan operator yang masih aktif).
- Hanya mode hitung penuh. Tidak ada sampel acak.
- Sesi yang macet bisa diselesaikan oleh admin atau dihapus lewat fitur hapus sesi.
- Catatan lama dapat dibersihkan manual dengan `SHARED_bersihkanCounts()` (menghapus catatan sesi yang selesai lebih dari 30 hari).

## 10. Offline dan keamanan data

- **Backup lokal dulu.** Setiap perubahan disimpan ke IndexedDB sebelum dikirim ke server, sehingga data tidak hilang walau jaringan putus atau HP mati.
- **Antrian kirim tunggal.** Maksimal satu permintaan berjalan dan satu menunggu (yang terbaru menang), supaya permintaan lambat tidak menimpa data baru.
- **Kirim ulang otomatis** saat koneksi kembali dan secara berkala.
- **Sesi final tidak bisa turun jadi draft**, baik di aplikasi maupun di server.
- **Pemulihan sesi:** sesi yang belum selesai bisa dilanjutkan dari backup lokal (bahkan tanpa jaringan) atau dari server.
- **Batas ukuran:** hasil sesi per sel dibatasi 49.000 karakter. Aplikasi memperingatkan saat mendekati batas dan menolak mengirim bila melewati, sambil tetap menyimpan di HP.
- **Indikator koneksi** menampilkan banner offline secara proaktif.
- Sesi bersama menyimpan antrian hitungan yang belum terkirim di HP dan melanjutkannya saat sesi dibuka lagi.

## 11. Keamanan dan akun

- Password disimpan sebagai **SHA-256 + salt** per user, tidak disimpan polos.
- **Token** login berlaku 24 jam. Token kedaluwarsa dibersihkan otomatis atau lewat trigger harian.
- **Pembatasan login:** 5 percobaan gagal per akun mengunci akun 5 menit.
- Semua aksi selain login **wajib token valid**. Aksi diawali `admin` hanya untuk peran admin.
- Error internal tidak dibocorkan ke klien (detail hanya di log Apps Script).
- Sheet sistem (`_Sessions`, `_Users`, `_Tokens`, `_Config`) tidak muncul sebagai gudang.
- Perbandingan hash memakai `safeCompare`.

**Wajib dilakukan setelah pasang:**
- Ganti password admin bawaan (`ADMIN_createFirstAdmin` / `ADMIN_resetPassword` berisi password contoh).
- Batasi akses ke spreadsheet; siapa pun yang bisa membuka sheet `_Users` dapat melihat hash password.

## 12. Referensi backend (API)

Semua permintaan: `POST` ke URL `/exec`, body JSON `{ "action": "...", "token": "...", ... }`. Balasan selalu JSON dengan `ok: true/false`.

**Kode galat stabil:** `AUTH_EXPIRED`, `FORBIDDEN`, `BUSY` (antre kunci, coba lagi), `TOO_LARGE`, `NOT_FOUND`, `SESSION_CLOSED`.

| Kelompok | Action | Jenis |
|---|---|---|
| Auth | `login`, `logout` | tulis |
| Admin | `adminListUsers` (baca), `adminAddUser`, `adminSetActive`, `adminDeleteSession` | admin |
| Gudang | `createAccount`, `listAccounts` (baca) | |
| Master | `upsertMaster` (tulis), `getMaster` (baca, paginasi opsional), `getTemplate`, `validateStructure` | |
| Sesi | `save` / `saveSession` (tulis), `load` / `loadSession`, `listGroupSessions`, `getTrend` (baca) | |
| Sesi Bersama | `sharedStart`, `sharedPush`, `sharedFinish` (tulis); `sharedList`, `sharedPull` (baca) | |

Aksi **baca** tidak mengantre kunci global. Aksi **tulis** memakai `LockService` dengan tunggu 10 dtk (di bawah timeout klien 15 dtk); bila gagal, server menjawab `BUSY` dan klien mencoba lagi.

## 13. Batas dan keterbatasan

| Batas | Nilai |
|---|---|
| Ukuran hasil per sesi (`dataJson`) | 49.000 karakter (batas sel Sheets 50.000) |
| Masa berlaku token | 24 jam |
| Timeout permintaan klien | 15 dtk (45 dtk untuk muat master) |
| Percobaan login gagal | 5, kunci 5 menit |
| Catatan per kirim (Sesi Bersama) | 100 |
| HP bersamaan (Sesi Bersama) | nyaman sampai sekitar 8–10 |
| Pengaman | Apps Script tidak bisa *push*; sinkron antar HP memakai polling |

Keterbatasan lain: sampling acak tidak tersedia di Sesi Bersama; PDF/Excel menampilkan status per kode+batch dengan selisih per baris mentah untuk baris Mode Jalan.

## 14. Pengujian

Folder `_uji/` berisi skrip dan bukti uji (Playwright, backend dimock agar tidak menyentuh data produksi), antara lain:
- `smoke.py`: alur login, tambah gudang, mulai STO, isi stok fisik, selesai, riwayat, export PDF.
- `integrasi.py`, `recon.py`: uji terpadu terhadap backend nyata (aksi baca/tolak saja).
- `HASIL-25-Okt.md`: ringkasan hasil uji.

Sesi Bersama diuji dengan dua konteks browser (dua "HP") dan server tiruan: gabung, hitung bersamaan di lokasi yang sama, edit di log, penolakan Selesai oleh non-pembuat, penutupan oleh pembuat, dan perpindahan otomatis HP lain ke layar hasil. Uji terhadap Apps Script asli perlu dilakukan di salinan spreadsheet sebelum produksi.

## 15. Pemecahan masalah

| Gejala | Penyebab umum | Solusi |
|---|---|---|
| "Sesi login habis" | Token kedaluwarsa (24 jam) atau dicabut | Login ulang. Progres aman di HP dan dikirim ulang |
| "Server sedang sibuk" | Antrean kunci penuh | Tunggu, dicoba ulang otomatis |
| "Data sesi terlalu besar" | `dataJson` > 49.000 karakter | Pakai sampel acak, pecah per gudang, atau minta admin |
| "Tersimpan lokal, akan disinkron" | Offline/timeout | Pastikan sinyal; kirim ulang otomatis |
| Tampilan lama setelah update | Cache service worker | Pastikan nama cache di `sw.js` naik, tutup dan buka ulang aplikasi |
| Tidak bisa memulai sesi bersama | Ada sesi bersama lama di gudang itu | Gabung ke sesi itu, atau admin menyelesaikan/menghapusnya |
| Hitungan operator lain tidak muncul | Polling tertunda (HP di background) | Buka aplikasi di layar depan; sinkron dalam beberapa detik |
| Lupa password admin | | Jalankan `ADMIN_resetPassword()` dari editor Apps Script (ubah password dulu) |

## 16. Riwayat versi ringkas

| Versi | Perubahan utama |
|---|---|
| 4.39–4.41 | Perbaikan deteksi stok negatif, IRA "–" bila belum ada hitungan, peringatan desimal satuan bulat, filter per lokasi |
| 4.42 | Percobaan Mode Rak (diganti pada 4.43) |
| 4.43 | **Mode Jalan** dan selisih per kode+batch |
| 4.44 | Tema baru, animasi ringan, mode malam disesuaikan |
| 4.45 | **Sesi Bersama** (sinkron banyak HP) + backend `SharedSync.gs` v3.3 |
| 4.46 | Audit Sesi Bersama: Selesai atomik (cek `seq`, `STALE`), ID perangkat di eid (akun sama di 2 HP), entri ditolak server dibatalkan di layar; backend Code.gs v3.4 |
| 4.47 | UI/UX Sesi Bersama: Tambah Item Baru jadi catatan sesi, kirim antrian sebelum Logout/Pindah gudang, tombol Selesai khusus pembuat/admin, edit qty log berbasis kunci baris, peringatan "sudah dihitung operator lain" sebelum Simpan |

---

*Dikembangkan untuk operasional gudang PT Rayard Deli Indonesia (RDI). Pertanyaan atau perbaikan: buat issue di repositori.*
