# USER_FLOW_WIREFRAME.md — Peta Alur & Wireframe Ringan StokCek

| Atribut | Keterangan |
|---|---|
| **Produk** | **StokCek** (`v5.3.0` frontend · `Code.gs` `v5.1` backend) |
| **Tujuan** | Acuan visual ringan (*low-fidelity*) dan peta alur layar utama agar setiap perubahan UI/UX tetap sederhana, konsisten, dan nyaman dibaca di lapangan |
| **Tanggal Pembaruan** | 19 Desember 2026 |
| **Dokumen Terkait** | [`PRD.md`](PRD.md) · [`DATA_CONTRACT.md`](DATA_CONTRACT.md) · [`ui-ux/`](ui-ux/) · [`../index.html`](../index.html) |

---

## 1. Peta Navigasi Aplikasi

### 1.1 Bottom Nav (Mobile) vs Sidebar Rail (Desktop)

| Halaman (`id`) | Label | Operator (4 tab) | Admin (5 tab) | Akses / Posisi |
|---|---|:---:|:---:|---|
| `page-home` | Beranda | ✅ | ✅ | Tab 1 |
| `page-mutasi` | Mutasi Harian | ❌ *(disembunyikan)* | ✅ | Tab 2 *(khusus Admin)* |
| `page-sampling` | Hitung Stok (STO) | ✅ | ✅ | Tab utama STO |
| `page-history` | Riwayat STO | ✅ | ✅ | Tab riwayat & laporan |
| `page-dashboard` | Dasbor Stok | ✅ *(mode aman/blind)* | ✅ | Tab analitik |
| `page-accounts` | Pilih & Kelola Gudang | ✅ *(pilih gudang)* | ✅ *(kelola)* | Rail Desktop / tombol Beranda |
| `page-settings` | Pengaturan & Akun | ✅ | ✅ | Rail Desktop / ikon gir header |
| `page-upload` | Upload Master Excel | ❌ | ✅ | Sub-halaman dari Pengaturan / Gudang |
| `page-admin-users` | Kelola Pengguna | ❌ | ✅ | Sub-halaman dari Pengaturan |

> **Catatan Navigasi:** Di tampilan mobile, Operator melihat **4 kolom** nav bawah yang rapi (`Beranda`, `STO`, `Riwayat`, `Dasbor`), sedangkan Admin melihat **5 kolom** (`Beranda`, `Mutasi`, `STO`, `Riwayat`, `Dasbor`).

---

## 2. Diagram Alur Pengguna

### 2.1 Alur Operator di Lantai Gudang
```mermaid
flowchart TD
    A(["Login Operator"]) --> B["Beranda (page-home)\nRingkas + 2 riwayat terbaru"]
    B --> C{"Ada sesi aktif?"}
    C -->|"Ya (Banner Lanjutkan / Gabung)"| D["Langsung masuk Sesi STO"]
    C -->|"Tidak"| E["Sampling STO (page-sampling)\n1. Pilih Gudang\n2. Pilih Mode (Semua / Acak / Zone)\n3. Mulai Solo atau Gabung Sesi Bersama"]
    E --> D
    D --> F{"Cara hitung?"}
    F -->|"Mode Daftar"| G["Isi stok fisik -> Enter lompat item kosong\nKalkulator / Scan Barcode opsional"]
    F -->|"Mode Jalan"| H["Cari SKU / Scan -> Isi Batch aktual -> Rak -> Qty\n(Batch & Rak ditambah dari fisik lapangan)"]
    G --> I["Tersimpan lokal di HP (aman saat offline)\nAuto-sync ke server saat ada sinyal"]
    H --> I
    I --> J{"Tipe sesi?"}
    J -->|"Solo"| K["Tekan Selesai STO\nKonfirmasi ringkasan"]
    J -->|"Sesi Bersama"| L["Tunggu status tersinkron\nAdmin menekan Selesai"]
    K --> M(["Hasil STO: PDF & Excel"])
    L --> M
```

### 2.2 Alur Admin / Supervisor
```mermaid
flowchart TD
    A(["Login Admin"]) --> B["Beranda Admin (page-home)\nRingkasan gudang + Buku Mutasi + Akses Cepat"]
    B --> C["Upload Master Excel (page-upload)\n4 kolom wajib + peringatan Unit ambigu\nChunk 350 baris"]
    B --> D["Mutasi Harian (page-mutasi)\nIN / OUT / MOVE / REJECT\nAlasan wajib bila stok minus + VOID"]
    B --> E["Atur Sistem (page-settings / page-admin-users)\nToleransi 2%, Blind Count, Wajib Tag, Akun"]
    C --> F["Buka Sesi STO / Pantau Sesi Bersama"]
    D --> F
    E --> F
    F --> G["Dasbor Stok (page-dashboard)\nPanel Aktivitas Petugas (ringkas -> klik detail)\nDrilldown Item L1 -> Rak L2 -> Hitungan L3"]
    G --> H{"Ada selisih besar / perlu cek?"}
    H -->|"Ya"| I["Cycle Count / Kartu Stok / Audit Drawer"]
    H -->|"Tidak"| J["Selesaikan Sesi Bersama (khusus Admin)"]
    I --> J
    J --> K(["_Ringkasan_STO, _Hasil_STO, PDF & Excel"])
```

---

## 3. Wireframe Ringan Layar Kunci (Mobile-First)

### 3.1 Beranda (`page-home`)
Operator dijaga tetap **bersih & bebas distraksi** (tanpa angka telemetri admin / ring IRA admin); Admin mendapat pintasan Buku Mutasi.

```text
+--------------------------------------+
| [StokCek]              [Refresh] [⚙] |
| Gudang: STO-WHRDI v                  |
+--------------------------------------+
| (Banner bila ada Draft / Sesi Aktif) |
| [Lanjutkan / Gabung Sesi]            |
+--------------------------------------+
|  [ + Catat Mutasi* ]  [ Mulai STO ]  |  (*khusus Admin)
+--------------------------------------+
| (Slot Buku Mutasi — khusus Admin)    |
+--------------------------------------+
| Riwayat Terbaru        Lihat Semua > |
|  • 19 Des · WHRDI · Selesai          |
|  • 18 Des · WHRDI · Selesai          |
+--------------------------------------+
| [Beranda] [Mutasi*] [STO] [Riw] [Dsb]|
+--------------------------------------+
```

### 3.2 Sampling STO — Setup 3 Langkah (`page-sampling`)
```text
+--------------------------------------+
| < Sampling STO                       |
+--------------------------------------+
| 1. Gudang       [ STO-WHRDI      v ] |
| 2. Mode Hitung  (●) Semua Item       |
|                 ( ) Sample Acak      |
|                 ( ) Per Zona         |
| 3. Mulai        [ Mulai STO Solo   ] |
|                 [ Mulai/Gabung SH  ] |
+--------------------------------------+
```

### 3.3 Mode Jalan & Sesi Bersama (Saat Menghitung)
> *Catatan:* Pada **Mode Blind Count**, stok sistem dan selisih disembunyikan total dari Operator.

```text
+--------------------------------------+
| < STO-WHRDI      [✓ Tersinkron · 3HP]|  (Indikator SH / Offline)
| Progress: [========----] 68%         |
+--------------------------------------+
| [Cari SKU / Nama / Spek...] [Scan]   |
+--------------------------------------+
| Item: RDI-03-01-000-0012             |
| Basic white 25 · 1,5*21*120          |
|                                      |
| Batch aktual : [ 261029        ]     |  (diisi dari fisik barang)
| Lokasi / Rak : [ C8            ]     |  (rak terakhir diingat)
| No Tag STO   : [ 4771          ]     |  (wajib bila kebijakan aktif)
| Jumlah Fisik : [ 21600  ] [Calc +/-] |
|                                      |
| [   Simpan & Lanjut (Enter)        ] |
+--------------------------------------+
| Belum Ditemukan (12) · Log Jalan (4) |
+--------------------------------------+
```

### 3.4 Dasbor Stok — Aktivitas Petugas Ringkas + Drilldown L1 → L2 → L3 (`page-dashboard`)
Desain ini mengunci 3 keputusan lapangan penting:
1. **Aktivitas Petugas Real-Time** ringkas secara default; klik baris petugas atau tombol **`Detail`** untuk memperluas.
2. **Satuan ambigu** (contoh: `450`, `10000m`) dipisah dengan label **`Satuan:`**, tidak ditempel langsung ke angka qty.
3. **Anti-duplikasi pada rak multi-hitungan** (contoh: `C8` dengan 4 hitungan): Level 2 hanya ringkasan padat; Level 3 menampilkan **satu daftar kronologis `#1..#N`**.

```text
+--------------------------------------+
| < Dasbor Stok       [Refresh] [Exp]  |
| [Filter] [Cari SKU / Rak / Tag...]   |
+--------------------------------------+
| Aktivitas Petugas (3)   [Detail]     |  <- default RINGKAS
| ▸ Satria · 14.22 · 5 hitungan        |  <- klik untuk lihat rincian
| ▸ Budi   · 14.18 · 3 hitungan        |
+--------------------------------------+
| ▼ 10141712                10.000     |  <- L1: tidak menempel "10.000 450"
|   Ada Fisik · 1 Ulang     Fisik      |
|   Taizhou Guo Xuan Machinery Co, Ltd |
|   5*300 · Satuan: 450                |  <- label Satuan terpisah
|   Rak 1/1 (F17)  |  Op: Satria 09.43 |
|   Sistem 0  ·  Lebih 10.000          |
|   [ Kartu Stok ]    [ Cycle Count ]  |
|   ---------------------------------- |
|   ▸ A30 · Ada Fisik           21.600 |  <- L2 tertutup (ringkas)
|   ▼ C8  · Ada Fisik           66.336 |  <- L2 terbuka (tanpa duplikasi)
|     4 hitungan · 4 tag · Op: Satria  |
|     -------------------------------- |
|     Rincian C8 (4 hitungan)          |  <- L3: 1 daftar kronologis #1..#N
|     #1 Tag 4752 · 13.59        1.536 |
|     #2 Tag 4765 · 14.15       21.600 |
|     #3 Tag 4766 · 14.16       21.600 |
|     #4 Tag 4771 · 14.22       21.600 |
|     Total: 66.336                    |
+--------------------------------------+
```

### 3.5 Upload Master Excel (`page-upload` — Khusus Admin)
```text
+--------------------------------------+
| < Upload Master       [Unduh Templ]  |
+--------------------------------------+
| [ Seret / Pilih File Excel (.xlsx) ] |
+--------------------------------------+
| master.xlsx · 3 baris siap · 3 SKU   |
| (Tabel pratinjau 5 baris; Unit aneh  |
|  seperti "450" / "10000m" disorot)   |
+--------------------------------------+
| [✓] 3 baris siap (1 catatan cek)     |
| Gudang: STO-WHRDI · Tambah/Perbarui  |
| [ Lanjutkan Upload ] [ Cara Simpan ] |
+--------------------------------------+
| [!] Nilai Unit tampak angka/dimensi  |  <- non-pemblokir
|     • Baris 2 · 10141712 · "450"     |
|     • Baris 3 · RDI-09 · "10000m"    |
+--------------------------------------+
```

### 3.6 Mutasi Harian (`page-mutasi` — Khusus Admin)
```text
+--------------------------------------+
| < Mutasi Harian        [Tutup Prd]   |
+--------------------------------------+
| [ IN ]  [ OUT ]  [ MOVE ]  [ REJECT ]|
+--------------------------------------+
| Barang / SKU : [ Cari / Scan       ] |
| Batch        : [ B24               ] |
| Dari Rak     : [ A-01              ] |
| Jumlah       : [ 12                ] |
| (Bila stok proyeksi < 0:)            |
| [!] Alasan wajib diisi!              |
| Alasan       : [ Pemakaian Int.  v ] |
| [       Simpan Mutasi              ] |
+--------------------------------------+
| Riwayat Mutasi Hari Ini (filter tgl) |
|  • OUT MAT-01 · 2 Pcs     [ VOID ]   |
+--------------------------------------+
```

---

## 4. Pedoman UX Lapangan (Checklist Review UI Baru)

Setiap penambahan layar atau modifikasi tampilan wajib lolos 7 cek berikut:
1. **Satu arah tanpa duplikasi:** informasi yang sudah jelas di kartu atas tidak diulang lagi di baris bawah.
2. **Satuan jelas:** angka kuantitas tidak boleh menempel dengan nilai `Unit` ambigu (gunakan `isAmbiguousUnit()`).
3. **Ringkas dulu, detail saat disentuh:** daftar log/aktivitas panjang tidak terbuka penuh sejak awal.
4. **Refresh tidak mengagetkan:** pembaruan otomatis wajib melewati render ulang jika data sama (*no-op skip*) dan menjaga posisi scroll pengguna.
5. **Ramah jempol & pencahayaan gudang:** teks minimal **`12px`**, area sentuh mobile minimal **`44px`**, kontras aman di tema Terang & Gelap.
6. **Jujur soal status jaringan:** bedakan jelas status ✓ tersinkron, ⏳ antrean offline, dan ⚠ gagal server.
7. **Aman untuk Blind Count:** tidak boleh ada bocoran angka stok sistem atau selisih di layar Operator saat mode hitung buta aktif.
