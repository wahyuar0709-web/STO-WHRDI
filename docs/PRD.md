# PRD — StokCek (Aplikasi Stock Opname & Mutasi Gudang)

| Atribut | Keterangan |
|---|---|
| **Nama Produk** | **StokCek** *(sebelumnya dikenal di arsip dokumentasi sebagai RDI-STO)* |
| **Perusahaan / Konteks** | PT Rayard Deli Indonesia — Operasional Gudang |
| **Versi Aplikasi Saat Ini** | Frontend `v5.3.0` · Backend `Code.gs` `v5.1` |
| **Status Dokumen** | *Living PRD (Baseline)* — disusun ulang dari aplikasi yang sudah berjalan + riset benchmark industri |
| **Tanggal Pembaruan** | 19 Desember 2026 |
| **Dokumen Terkait** | [`../README.md`](../README.md) · [`../AGENT.md`](../AGENT.md) · [`ui-ux/`](ui-ux/) · [`dashboard/`](dashboard/) · [`audits/`](audits/) |

> **Catatan Sinkronisasi:** Seluruh poin penting di `README.md`, `docs/PRD.md`, dan `docs/DATA_CONTRACT.md` telah diselaraskan dengan kondisi aktual **StokCek `v5.3.0`** dan **`Code.gs` `v5.1`**.

---

## 1. Tujuan Produk, Masalah Gudang & Target Pengguna

### 1.1 Masalah yang Diselesaikan
Sebelum adanya StokCek, pencatatan *stock opname* (STO) di gudang menghadapi beberapa hambatan lapangan yang umum:
1. **Selisih sulit dilacak** karena pencatatan kertas/Excel manual rawan salah hitung, salah baca satuan, dan tertukar antar rak atau batch.
2. **Bias angka sistem:** ketika operator melihat stok sistem saat menghitung, angka fisik cenderung "disesuaikan" agar tampak cocok (*confirmation bias*).
3. **Sinyal gudang tidak stabil:** aplikasi yang wajib online membuat pekerjaan berhenti atau data hilang saat HP masuk area rak/sudut sinyal lemah.
4. **Satu gudang dihitung banyak orang:** koordinasi antar operator sering menyebabkan barang terhitung ganda atau saling menimpa angka di file bersama.
5. **Rekap & laporan lambat:** admin harus menggabungkan lembar hitung manual untuk mencari nilai **IRA** (*Inventory Record Accuracy*), daftar selisih, dan barang yang perlu hitung ulang.

### 1.2 Tujuan Produk
- Menyediakan aplikasi mobile-first **PWA** (*Progressive Web App*) yang tetap berjalan lancar saat sinyal putus (*offline-first*).
- Mempercepat perhitungan stok fisik untuk gudang berbasis **Kode Barang + Batch + Lokasi Rak**, baik secara individu maupun keroyokan (**Sesi Bersama**).
- Menjaga keakuratan hasil melalui **Blind Count**, validasi **Tag STO**, pencatatan **Mutasi Harian**, serta klasifikasi selisih otomatis.
- Menyajikan dashboard dan laporan **PDF/Excel** yang mudah dibaca di lapangan oleh operator maupun admin tanpa membingungkan.

### 1.3 Target Pengguna
- **Operator Gudang:** pengguna HP di lantai gudang; butuh alur cepat, tombol besar, tampilan ringkas, dan tahan offline.
- **Admin Gudang / Supervisor:** pengelola master stok, akun pengguna, pengaturan aturan hitung, pemantauan progres real-time, koreksi/void mutasi, serta penarikan laporan akhir.

---

## 2. Referensi & Benchmark Aplikasi Serupa

Sebagai pembanding, berikut rangkuman benchmark dari **6 aplikasi stok opname / WMS** populer (**Sortly, Katana Cloud Inventory, Cin7, Oracle NetSuite WMS, Odoo, SAP WM/EWM**) terhadap kondisi **StokCek v5.3.0**.

### 2.1 Tabel Perbandingan Fitur

| Kemampuan / Praktik Terbaik | Sortly | Katana | Cin7 (Core/Omni) | NetSuite WMS | Odoo | SAP WM/EWM | **StokCek (Saat Ini)** |
|---|---|---|---|---|---|---|---|
| **Offline-first di HP** | ✅ Penuh (jeda sinkron, simpan lokal, auto-sync) | ❌ Wajib online | ❌ Wajib online | ❌ Wajib jaringan | ⚠️ Terbatas | ⚠️ Terbatas | ✅ **Sudah Ada** (`IndexedDB` + antrean sinkron + PWA) |
| **Scan Barcode / QR** | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Wajib berurutan | ✅ Ya | ✅ Ya | ✅ **Sudah Ada** (akselerator input, belum wajib urut) |
| **Blind Count (sembunyikan stok sistem)** | ⚠️ Opsional / visual | ⚠️ Terbatas | ⚠️ Konfigurasi | ✅ Ya | ✅ Via aturan ketat | ✅ Ya | ✅ **Sudah Ada** (ditegakkan di `Code.gs` + frontend) |
| **Pelacakan Batch & Lokasi Rak** | ⚠️ Folder/tag | ✅ Batch/expiry/serial | ✅ Bin/zone | ✅ Bin/lot/serial | ✅ Lot/location | ✅ Bin/handling unit | ✅ **Sudah Ada** (`Code + Batch + Lokasi`) |
| **Hitung paralel banyak HP** | ⚠️ Multi-user | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya | ✅ **Sudah Ada** (Sesi Bersama `SH`, 2–8 HP) |
| **Kunci lokasi / *freeze* transaksi saat STO** | ❌ Tidak | ⚠️ Terbatas | ✅ Ya (blokir pindah/kirim) | ✅ Ya | ⚠️ Parsial | ✅ Ya | ⚠️ **Parsial** (pakai `cutOffAt` & blokir Void STO aktif, belum kunci penuh per rak) |
| **Scan wajib urut: Rak dulu → lalu SKU** | ❌ Tidak | ❌ Tidak | ⚠️ Opsional | ✅ Ya | ⚠️ Opsional | ✅ Ya | ❌ **Belum Ada** |
| **Klasifikasi ABC / jadwal *cycle count*** | ❌ Tidak | ❌ Tidak | ⚠️ Parsial | ✅ Ya | ✅ Ya | ✅ Ya | ❌ **Belum Ada** (hanya `full`/`random`/`zone`) |
| **Toleransi selisih otomatis & hitung ulang** | ❌ Manual | ⚠️ Discrepancy review | ⚠️ Manual | ✅ Ya | ⚠️ Manual | ✅ Ya (tolerance group) | ⚠️ **Parsial** (toleransi default 2% + flag `needRecount`; belum auto-tugaskan ke petugas ke-2 buta) |
| **Kode alasan selisih (*reason code*)** | ❌ Tidak | ⚠️ Catatan | ⚠️ Catatan | ✅ Ya | ⚠️ Catatan | ✅ Wajib (`LI20`/`MI07`) | ⚠️ **Parsial** (wajib alasan pada stok negatif, belum wajib pada semua selisih STO) |
| **Nilai uang selisih (Qty × Harga Pokok)** | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya | ✅ Ya | ❌ **Belum Ada** |
| **Persetujuan bertingkat (Supervisor → Finance)** | ❌ Tidak | ❌ Tidak | ⚠️ Auto-journal | ✅ Ya | ✅ Approval gate | ✅ Ya | ❌ **Belum Ada** (Admin langsung tutup sesi) |
| **Foto barang & arsip audit PDF** | ✅ Foto kuat | ✅ Worksheet cetak | ✅ Laporan | ✅ ERP ledger | ✅ Audit PDF | ✅ Arsip ERP | ⚠️ **Parsial** (Audit PDF & Excel ada; foto item belum) |
| **Biaya & kemandirian infrastruktur** | Berlangganan | Berlangganan | Berlangganan | Enterprise | Hosting/lisensi | Enterprise | ✅ **Gratis / ringan** (Google Sheets + Apps Script) |

### 2.2 Enam Pilar *Best Practice* Industri (Acuan Evaluasi StokCek)
Dari literatur operasional **Odoo, SAP WM/EWM, NetSuite, Cin7, Katana, dan Sortly**, enam praktik terbaik yang paling berpengaruh terhadap akurasi gudang adalah:
1. **Persiapan & pembekuan transaksi (*cut-off / location freeze*)** sebelum hitung agar angka sistem tidak bergerak di tengah STO.
2. **Blind Count ketat** untuk mencegah bias pencocokan angka sistem oleh operator.
3. **Alur scan berurutan & kejelasan satuan (UOM)** (*bin → SKU*, prompt satuan yang jelas) guna menekan salah rak dan salah konversi dus/pcs/meter.
4. **Ambang toleransi & hitung ulang buta oleh petugas kedua** (bukan petugas pertama yang mengulang angkanya sendiri).
5. **Kode alasan selisih + dampak finansial** agar tim gudang dan manajemen memprioritaskan investigasi dari selisih bernilai terbesar.
6. **Pemisahan tugas & gerbang persetujuan (*approval gate*)** sebelum selisih memengaruhi saldo buku besar, lengkap dengan arsip audit bertanda waktu.

---

## 3. Peran Pengguna & Hak Akses (RBAC)

| Hak Akses / Aksi | Operator | Pembuat Sesi Bersama | Admin |
|---|:---:|:---:|:---:|
| Login / logout & ganti password sendiri | ✅ | ✅ | ✅ |
| Lihat daftar gudang & tarik master ke HP | ✅ | ✅ | ✅ |
| Buat & hitung STO solo (`Mode Daftar` / `Mode Jalan`) | ✅ | ✅ | ✅ |
| Gabung & input hitungan pada **Sesi Bersama** | ✅ | ✅ | ✅ |
| Ubah/hapus hitungan **milik sendiri** di Sesi Bersama | ✅ | ✅ | ✅ |
| Ubah/hapus hitungan operator lain di Sesi Bersama | ❌ | ❌ | ❌ *(dilarang agar jejak tetap bersih)* |
| Tekan **Selesai** pada Sesi Bersama | ❌ | ❌ *(khusus Admin)* | ✅ |
| Tutup paksa sesi bersama yang macet / terlupa | ❌ | ✅ | ✅ |
| Unduh laporan PDF & Excel (setelah sesi selesai) | ✅ | ✅ | ✅ |
| Akses menu **Mutasi Harian** (`IN`/`OUT`/`MOVE`/`REJECT`) & `VOID` | ❌ *(disembunyikan)* | ❌ | ✅ |
| Unggah master Excel/CSV & kelola gudang | ❌ | ❌ | ✅ |
| Kelola akun operator & reset password | ❌ | ❌ | ✅ |
| Ubah konfigurasi toleransi, *Blind Count*, dan `enforceRequireTag` | ❌ | ❌ | ✅ |
| Lihat Dashboard Analitik & Aktivitas Petugas Real-Time | ⚠️ Terbatas/sesuai role | ⚠️ Terbatas/sesuai role | ✅ |

---

## 4. Ruang Lingkup Produk

### 4.1 Dalam Cakupan (*In-Scope* — v5.x)
- Aplikasi web PWA mobile-first (`StokCek`) berbahasa Indonesia untuk operasional gudang PT Rayard Deli Indonesia.
- Manajemen multi-gudang (1 sheet master per gudang di Google Sheets).
- Alur STO individu & paralel (**Sesi Bersama** `SH`), dengan dukungan offline penuh di perangkat operator.
- Pencatatan mutasi stok harian dan proyeksi saldo terhadap `cutOffAt`.
- Dashboard analitik selisih, pemantauan aktivitas petugas, serta ekspor PDF dan Excel.

### 4.2 Di Luar Cakupan (*Out-of-Scope* — v5.x)
- Integrasi langsung *two-way* ke ERP (SAP/Odoo/NetSuite) atau sistem akuntansi/keuangan.
- Manajemen *purchase order*, penerimaan faktur, pengiriman pelanggan (*picking/packing/shipping*), atau pelacakan armada.
- Valuasi biaya/HPP (FIFO/Average/LIFO) dan jurnal selisih keuangan otomatis.
- Aplikasi native iOS/Android terpisah (cukup PWA).
- Koneksi *real-time* WebSocket sub-detik (v5.x menggunakan *polling* 5–10 detik).

---

## 5. Kebutuhan Fungsional per Modul

### 5.1 Autentikasi, Akun & Keamanan Sesi
- **F-AUTH-01:** Login memakai username dan password; password disimpan sebagai hash **SHA-256 + salt (v2)** di sheet `_Users`.
- **F-AUTH-02:** Token sesi berlaku **24 jam** (sheet `_Tokens`); bila habis, pengguna diminta login ulang tanpa menghapus hitungan lokal yang belum tersinkron.
- **F-AUTH-03:** Proteksi brute-force: **5 kali salah password** mengunci akun sementara selama **5 menit**.
- **F-AUTH-04:** Admin dapat menambah pengguna, menonaktifkan, atau mereset password; tersedia `ADMIN_resetPassword()` pada `Code.gs` untuk pemulihan darurat.

### 5.2 Gudang & Impor Master Excel/CSV
- **F-MST-01:** Admin dapat membuat/memilih gudang dan mengunggah file Excel/CSV menggunakan web worker (`xlsx-worker.js`) tanpa membekukan layar HP.
- **F-MST-02:** Upload dipecah bertahap per **350 baris** (chunk pertama memakai mode `replace` atau `upsert` pilihan admin; chunk berikutnya otomatis `upsert`). Setelah sukses, cache lokal `StoMasterCache` dibersihkan agar perangkat menarik versi terbaru.
- **F-MST-03:** Kolom standar master: `Material Code`, `Material Name`, `Spesifikasi`, `Tanggal Kedatangan`, `Batch`, `Lokasi`, `Stok Inventory`, `Unit`, `Supplier`.
  - **Kolom wajib & alasan bisnis (disengaja):** hanya 4 kolom wajib (`Material Code`, `Material Name`, `Stok Inventory`, `Unit`); kolom `Spesifikasi`, `Kategori`, `Tanggal Kedatangan`, `Batch`, `Lokasi`, dan `Supplier` bersifat opsional (didukung tombol inline *"Lanjutkan Upload"*). Dalam operasional **Blind Count / STO lapangan**, Excel master berfungsi sebagai **database referensi barang** (`kode`, `nama`, `spesifikasi`, `jumlah sistem`, `unit`), sedangkan **`Batch` dan `Lokasi` aktual ditambahkan langsung oleh operator dari fisik barang saat menghitung di lapangan**.
  - **Peringatan `Unit` ambigu:** preview upload otomatis menyorot dan memberi peringatan non-pemblokir untuk nilai `Unit` yang berupa angka atau dimensi (misalnya `450` atau `10000m`) agar admin dapat memeriksanya sebelum mengunggah.
- **F-MST-04:** Proteksi *formula injection*: sel yang diawali `=`, `+`, `-`, atau `@` diamankan otomatis.
- **F-MST-05:** Sinkronisasi efisien: `fetchAllMasterRows()` mengecek metadata (`getMasterMeta`) dulu; bila tanda tangan sama dengan `StoMasterCache`, tidak ada unduhan ulang baris master (paginasi `limit: 800` bila berubah).

### 5.3 Sampling STO (3 Langkah) — Mode Daftar & Mode Jalan
- **F-STO-01:** Operator melewati 3 langkah jelas: **(1) Pilih gudang → (2) Pilih mode (`Semua Item` / `Sample Acak` / `Zone`) → (3) Mulai STO (sendiri) atau Mulai/Gabung Sesi Bersama**.
- **F-STO-02 (Mode Daftar):** menampilkan daftar baris master yang dapat difilter (*Belum dihitung*, *Perlu hitung ulang*, dll.), diisi cepat dengan tombol **Enter** (langsung lompat ke item kosong berikutnya), serta tombol **Tambah Batch Baru** dan **Tambah Item Baru** untuk temuan lapangan.
- **F-STO-03 (Mode Jalan):** alur menyusuri rak satu putaran cepat: **Cari barang → Pilih/ketik batch → Isi lokasi (lokasi terakhir diingat) → Isi jumlah & Enter**. Mengisi rak yang sama dua kali **menjumlahkan** hitungan (misal dua palet). Lokasi/batch yang tidak ada di master otomatis ditandai sebagai **temuan baru**.
- **F-STO-04 (Lanjutkan Draf):** sesi yang belum selesai dapat dilanjutkan dari banner **Lanjutkan**, bahkan saat offline. Sesi yang sudah **Selesai** tidak boleh kembali menjadi draf.

### 5.4 Sesi Bersama (`SH` — Multi-HP)
- **F-SH-01:** Satu gudang hanya memiliki **satu** sesi bersama aktif dalam satu waktu; hanya berlaku untuk mode hitung penuh (bukan sampel acak).
- **F-SH-02:** Bila sesi bersama sudah berjalan, operator lain melihat banner *"Sesi bersama sedang berjalan"* dan diminta konfirmasi sebelum bergabung.
- **F-SH-03:** Tiap operator hanya dapat mengedit hitungannya sendiri sehingga **tidak saling menimpa**. Angka beberapa operator pada barang & rak yang sama dijumlahkan dan dirinci per operator.
- **F-SH-04:** Sinkronisasi memakai *polling* berkala (**5–10 detik**) dengan indikator status kirim pada bar atas: ✓ tersinkron, ⏳ menunggu kirim, ⚠ offline.
- **F-SH-05:** Hanya **Admin** yang dapat menekan **Selesai** pada Sesi Bersama (untuk menutup paksa sesi terlupa tanpa hasil dapat dilakukan pembuat sesi atau Admin). Aplikasi menolak penyelesaian (`STALE`) bila masih terdeteksi catatan yang lebih baru/belum masuk. Saat ditutup, HP operator lain otomatis pindah ke layar hasil; tombol export disembunyikan selama sesi masih berjalan.

### 5.5 Blind Count (Zero-Leakage)
- **F-BLD-01:** Bila diaktifkan admin, stok sistem dan angka selisih **disembunyikan sepenuhnya** dari operator — ditegakkan baik di respons `Code.gs` maupun tampilan frontend.
- **F-BLD-02:** Di mode Blind Count, operator hanya melihat status netral seperti *"Tercatat"* atau *"Perlu Hitung Ulang"* tanpa bocoran jumlah ekspektasi.

### 5.6 Kalkulator, Multi-Lokasi & Validasi Tag STO
- **F-CAL-01:** Kalkulator bawaan mendukung ekspresi hitung kemasan (`dus × isi + sisa`) dan pecahan beberapa lokasi memakai parser aman `safeEvalMath()` (tanpa `eval()` / `new Function()`).
- **F-TAG-01:** Mendukung pencatatan **Tag STO** (`parseTagTokens`), deteksi konflik tag ganda (`findTagConflict`), serta pengaturan admin `enforceRequireTag` untuk mewajibkan nomor tag bila kebijakan gudang mengharuskannya.

### 5.7 Pemindai Barcode / QR Offline
- **F-SCN-01:** Menyediakan pemindai barcode/QR untuk mempercepat pencarian item/kode di lapangan tanpa bergantung pada layanan cloud pihak ketiga.
- **F-SCN-02:** Input manual tetap selalu tersedia sebagai cadangan jika label rusak atau kamera tidak mendukung.

### 5.8 Mutasi Harian, Cut-Off & Void (Khusus Admin)
- **F-MUT-01:** Pencatatan mutasi harian mendukung jenis **`IN`**, **`OUT`**, **`MOVE`**, dan **`REJECT`** dengan dukungan antrean offline `StoLedgerDB`.
- **F-MUT-02:** Proyeksi stok (`js/core/projection.js`) memperhitungkan batas waktu **`cutOffAt`** sehingga selisih STO tetap dapat ditelusuri terhadap transaksi yang terjadi sebelum/sesudah pemotongan.
- **F-MUT-03:** Mendukung pembatalan (`VOID`) transaksi mutasi (dengan penjagaan konflik terhadap STO aktif). Transaksi yang menyebabkan stok negatif **wajib** menyertakan alasan.

### 5.9 Dashboard Analitik & Aktivitas Petugas Real-Time
- **F-DSH-01:** Menampilkan ringkasan eksekutif (status stok, nilai IRA, progres cakupan, tren historis, umur stok) serta filter interaktif (lokasi, operator, kategori, kondisi).
- **F-DSH-02:** **Aktivitas Petugas Real-Time** tampil **ringkas secara default** (satu baris padat per petugas) dan membuka detail lengkap saat diklik — tersedia pula tombol toggle **`Detail / Ringkas`** di header panel.
- **F-DSH-03:** Drilldown item 3 tingkat tanpa duplikasi:
  - **Level 1 (Kartu Item):** kode, nama, spesifikasi, total fisik vs sistem, status selisih, jumlah rak, operator terakhir.
  - **Level 2 (Ringkasan Rak):** ringkas dan dapat dibuka (*accordion*), hanya menampilkan lokasi, status, total lokasi, jumlah catatan/tag, dan penanda temuan/split.
  - **Level 3 (Rincian Hitungan):** **satu daftar kronologis** `#1..#N` sesuai urutan pencatatan tag (termasuk baris master split yang belum dihitung jika ada), tanpa pengulangan daftar yang sama di Level 2.
- **F-DSH-04:** Menyediakan akses cepat **Kartu Stok** dan **Cycle Count** serta aksi *memoization* (`dashInvalidateMemo`) agar filter tetap responsif.

### 5.10 Riwayat, Audit & Ekspor Laporan
- **F-RPT-01:** Semua sesi tersimpan dalam riwayat STO (`_Sessions`, `_Ringkasan_STO`, `_Hasil_STO`) dan jejak aktivitas penting dicatat di `_AuditLog`.
- **F-RPT-02:** Mendukung pembangunan data audit (`buildStoAuditData`) dan ekspor **PDF** (`jspdf.min.js`) serta **Excel** (`xlsx.min.js`) langsung di perangkat (berjalan tanpa internet setelah aset ter-cache).

---

## 6. Standar Logika Bisnis & Perhitungan

### 6.1 Kunci Agregasi Stok
- Pada **Mode Jalan** (`row.walk === true`) maupun laporan terkonsolidasi (`evalUnits`), perbandingan selisih dihitung berdasarkan **`Material Code + Batch`** (`gkey(r)`), **bukan per rak**. Tujuannya agar barang yang sekadar pindah dari rak A ke rak B tidak salah dianggap hilang/lebih.

### 6.2 Klasifikasi Selisih (`classifyVariance`)

| Kondisi | Kode Status | Arti Lapangan | Perlu Hitung Ulang? | Warna Indikator |
|---|---|---|:---:|---|
| Sistem `= 0`, Fisik `> 0` | `unrecorded` | Stok tak tercatat / temuan baru | Ya | Oranye |
| Sistem `> 0`, Fisik `= 0` | `criticalShort` | Stok hilang total | Ya | Merah |
| Fisik `= Sistem` | `match` | Sesuai persis | Tidak | Hijau |
| `\|Selisih\| % ≤ toleransi` (bawaan `2%`) | `minor` | Dalam batas toleransi | Tidak | Biru |
| `\|Selisih\| % > toleransi` | `major` | Selisih besar | Ya | Oranye |

### 6.3 Rumus IRA (*Inventory Record Accuracy*)
```text
IRA = (Jumlah Match + Jumlah Minor) ÷ Jumlah Barang yang Sudah Dihitung × 100%
```
- Barang yang belum dihitung **tidak** ikut memengaruhi pembagi IRA.
- Bila belum ada satu pun barang yang dihitung, IRA ditampilkan sebagai `"–"`.

### 6.4 Kompresi Sesi Besar (`__v: 2`)
- Jika jumlah baris sesi `> 350`, `encodeSessionDataJson(rows, true)` mengemas data menjadi format tuple ringkas `{ __v: 2, cols, rows }` (membuang nilai default/redundan dan `null` di akhir baris) agar efisien disimpan di Google Sheets dengan pecahan dinamis hingga **60 kolom (~2.880.000 karakter)**.
- `unpackSessionRowsClient` tetap kompatibel membaca format array lama maupun format `__v: 2`.

---

## 7. Standar Pengalaman Pengguna Lapangan (*Field UX*)

Aturan berikut dikunci berdasarkan temuan langsung dari penggunaan di lapangan (termasuk evaluasi screenshot operator):

1. **Anti Salah Baca Qty vs Satuan:**
   - Pada kasus master yang kolom `Unit`-nya berisi angka atau dimensi (contoh nyata: `450` atau `10000m`), angka qty tidak boleh ditempel langsung menjadi `10.000 450` atau `10.000 10000m`.
   - Fungsi `isAmbiguousUnit()` memisahkan satuan ambigu dari angka utama dan menampilkannya dengan label jelas (misalnya `Satuan: 450` / `Satuan: 10000m`), sedangkan satuan teks lazim (`Pcs`, `Kg`, `m`, `Roll`) tetap dapat tampil rapi di samping qty.
2. **Satu Arah, Tanpa Informasi Berulang (Anti-Duplikasi):**
   - Pada kartu drilldown rak (contoh nyata: rak `C8` dengan 4 hitungan tag), daftar `#1..#N` **tidak boleh muncul dua kali** (sebagian di Level 2 lalu diulang terbalik di Level 3). Level 2 cukup menjadi ringkasan rak; Level 3 menampilkan satu daftar kronologis `#1..#N` yang urut sesuai urutan pencatatan tag.
   - Sub-judul/spesifikasi yang sudah terlihat di Level 1 tidak diulang secara redundan di tampilan mobile Level 2.
3. **Ringkas Dulu, Detail Saat Diklik (*Progressive Disclosure*):**
   - Daftar petugas di **Aktivitas Petugas Real-Time** maupun item dashboard menampilkan informasi kunci saja secara default agar cepat dipindai di lapangan; detail lengkap baru muncul saat disentuh/diklik.
4. **Refresh Mulus & Anti-Loncat Scroll:**
   - Pembaruan berkala (*polling*) di Dashboard, Beranda, Walk Log, bar Sesi Bersama, dan `syncServerConfig` **wajib melewati rebuild DOM** jika data efektif tidak berubah (*no-op skip*).
   - Jika DOM memang harus diperbarui, posisi scroll pengguna (*scroll anchor*) wajib dipertahankan agar layar tidak tiba-tiba melompat kembali ke item ke-1 saat operator sedang membaca item ke-3 atau ke bawahnya.
5. **Ergonomi HP Gudang:**
   - Ukuran teks minimal **`12px`** (keterbacaan di pencahayaan gudang).
   - Area sentuh tombol/baris interaktif di mobile minimal **`44px`**.
   - Mendukung **tema Terang & Gelap** (*light/dark mode*) serta navigasi responsif (*bottom nav* di mobile, *rail* di desktop).

---

## 8. Kebutuhan Non-Fungsional & Keamanan

| Aspek | Standar / Batasan Saat Ini |
|---|---|
| **Offline & Ketahanan Data** | *Write-local-first* via `IndexedDB` (`StoLocalDB`, `StoMasterCache`, `StoLedgerDB`). Aset aplikasi, `xlsx.min.js`, dan `jspdf.min.js` di-cache lewat Service Worker (`sw.js`). |
| **Keamanan Frontend (CSP)** | `script-src 'self'` ketat. Dilarang `<script>`/`<style>` inline dan atribut `on*=`; semua interaksi memakai delegasi atribut `data-*` di `js/core/events.js`. |
| **Pencegahan XSS & Eksekusi** | Semua data dinamis wajib di-`escapeHtml(...)`. Dilarang `eval()` / `new Function()`. |
| **Akses Storage & Observability** | Akses `localStorage` terpusat lewat `js/core/config.js` (`lsGet`/`lsSet`/`lsRemove`/`lsGetJson`). Dilarang blok `catch` kosong tanpa `reportLocalError()`. |
| **Arsitektur & Performa** | Classic script (`defer`) tanpa bundler, tetap lancar untuk master ribuan baris (~5.000+ SKU) dengan paginasi `limit: 800`, web worker Excel, dan memoization dashboard. |
| **Batas Kapasitas Backend** | Google Sheets + Apps Script cocok untuk **±2–8 HP bersamaan** (polling 5–10 detik) dan ukuran hasil sesi hingga **2.880.000 karakter** (dipecah otomatis hingga 60 kolom). |
| **Keamanan Server Lokal** | `server.js` memakai whitelist `PUBLIC_FILES`, headers keamanan, dan `Cache-Control: no-cache, no-store, must-revalidate` untuk `sw.js`. |

---

## 9. Risiko, Celah vs Benchmark & Rekomendasi Prioritas

Berdasarkan hasil perbandingan dengan **Sortly, Katana, Cin7, NetSuite WMS, Odoo, dan SAP WM/EWM**, berikut celah nyata yang disarankan masuk daftar pengembangan berikutnya:

| Prioritas | Celah Saat Ini | Referensi Industri | Usulan Perbaikan |
|---|---|---|---|
| **P0 (Selesai ✅)** | Peringatan validasi untuk nilai `Unit` ambigu (misal `450`, `10000m`) saat upload Excel | Validasi UOM (NetSuite / SAP) | **Sudah diterapkan** (peringatan non-pemblokir di preview upload + highlight kolom Unit + `xlsx-worker.js`) |
| **P1 (Akurasi stok)** | Hitung ulang hanya diberi tanda `needRecount`, masih bisa diisi oleh operator yang sama | SAP WM/EWM (*blind recount by 2nd counter*) | Tambahkan opsi penugasan **recount buta ke operator berbeda/supervisor** |
| **P1 (Kontrol selisih)** | Belum ada kode alasan wajib untuk setiap selisih mayor saat penutupan STO | SAP (`LI20`/`MI07`) & NetSuite | Tambahkan *reason code* terstruktur (mis. salah input, salah rak, rusak, belum tercatat mutasi) sebelum tutup sesi |
| **P1 (Selesai ✅)** | Sinkronisasi `README.md`, `PRD.md`, `DATA_CONTRACT.md`, serta pembatasan server-side `pushMutations`/`voidMutation` | Tata kelola & keamanan produk | **Sudah diterapkan** (seluruh dokumen selaras `v5.3.0`, mutasi dibatasi Admin di `ADMIN_ONLY_ACTIONS`) |
| **P2 (Label & scan)** | Label fisik gudang **belum memiliki QR code**, sehingga scanner baru bersifat opsional | Sortly / Katana / NetSuite WMS | Tahap 1: **Cetak Label QR (PDF)** langsung dari data master (mulai dari label rak dulu). Tahap 2 (setelah label terpasang): mode opsional wajib scan Rak → SKU |
| **P2 (Efisiensi STO)** | Belum ada klasifikasi **ABC** & penjadwalan *cycle count* | Odoo / NetSuite / Cin7 | Tambahkan label kelas ABC (berdasarkan frekuensi gerak atau nilai) dan jadwal hitung rutin |
| **P2 (Tata kelola)** | Tidak ada nilai uang selisih (`Qty × HPP`) & *approval gate* multi-level | Semua WMS modern | Jika data harga tersedia, tampilkan dampak finansial di laporan admin + tahap *Draft → Review Supervisor → Final* |
| **P3 (Skala jangka panjang)** | Codebase monolitik (~39.114 baris total; `sampling.js` 6.423 baris, `Code.gs` 5.248 baris, `dashboard.js` 4.424 baris) & batas Google Sheets (2–8 HP) | Arsitektur WMS skala tumbuh | Rencana **v2**: migrasi bertahap ke TypeScript modular + database relasional (**PostgreSQL**) bila pengguna paralel >8–10 HP atau integrasi ERP dimulai |

---

## 10. Kriteria Penerimaan & Indikator Keberhasilan

### 10.1 Kriteria Penerimaan Teknis (Sudah Terverifikasi pada Baseline v5.3.0)
- `npm run lint` lulus tanpa galat sintaks di seluruh skrip frontend, worker, server, dan test runner.
- `npm test` (`tests/run.js`) lulus penuh (**66/66 pengujian** — mencakup CSP hygiene, handler `data-*` lengkap, `localStorage` terpusat, logika bisnis `classifyVariance`/`computeIRA`/`gkey`, kompresi `__v: 2`, *Blind Count*, *Sesi Bersama*, panel petugas ringkas, *smooth polling* & *scroll anchor*, `isAmbiguousUnit`, serta drilldown rak bebas duplikasi).
- Tidak ada kebocoran angka stok sistem ke operator saat *Blind Count* aktif.

### 10.2 Indikator Keberhasilan Operasional (Target UAT Lapangan)
- **Waktu hitung per sesi:** lebih cepat dibanding metode kertas/Excel karena *Mode Jalan* dan kalkulator multi-lokasi.
- **Zero data loss:** tidak ada hitungan hilang saat jaringan gudang terputus atau aplikasi ditutup lalu dibuka kembali.
- **Keterbacaan lapangan:** 0 kasus operator salah membaca angka qty karena satuan ambigu, dan 0 keluhan layar meloncat ke atas saat pembaruan otomatis.
- **Akurasi inventori:** nilai **IRA** terpantau per sesi dan tren antar bulan terlihat jelas di dashboard admin.

---

## 11. Rencana Kelengkapan Dokumentasi Berikutnya (*Living Docs*)

PRD ini adalah **Langkah 1** dari rangkaian dokumentasi yang akan dibangun bertahap bersama tim:
1. **`docs/PRD.md`** *(dokumen ini — review aturan bisnis & ruang lingkup)*
2. **`docs/DATA_CONTRACT.md`** *(kamus data master Excel, aturan validasi kolom wajib/opsional, skema sheet & payload API `Code.gs`, format `__v: 2`)*
3. **Alur & Wireframe Ringan** *(peta alur layar utama operator vs admin untuk acuan perubahan UI berikutnya)*
4. **`docs/UAT_CHECKLIST.md`** *(skenario uji lapangan di HP asli: sinyal putus, 2 HP Sesi Bersama, Blind Count, tag ganda, satuan ambigu, multi-hitungan per rak)*
5. **`docs/ROADMAP_V2.md`** *(rencana bertahap fitur benchmark P0–P3 dan opsi migrasi arsitektur)*
