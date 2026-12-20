# StokCek — Aplikasi Stock Opname Gudang

**StokCek** adalah aplikasi di HP untuk **menghitung stok fisik gudang** (*stock opname* atau STO) dan membandingkannya dengan stok di sistem. Hasilnya langsung berupa daftar selisih, nilai akurasi (**IRA**), dan laporan PDF/Excel. Dibuat untuk PT Rayard Deli Indonesia.

- **Versi aplikasi:** 5.3.0 · **Versi backend (`Code.gs`):** v5.1
- **Bahasa:** Indonesia · **Jenis:** PWA (bisa dipasang di layar utama HP, tetap jalan saat sinyal putus)
- **Cocok untuk:** gudang yang barangnya punya **kode, batch, dan lokasi rak**

---

## 1. Singkatnya, apa yang terjadi?

```mermaid
flowchart LR
    A["Admin<br/>unggah master Excel"] --> S[("Google Sheets<br/>sebagai database")]
    S <--> B["Backend<br/>Google Apps Script<br/>(Code.gs)"]
    B <--> H["HP operator<br/>aplikasi StokCek"]
    H --> L["Simpan lokal di HP<br/>(aman saat offline)"]
    H --> R["Hasil: IRA, daftar selisih,<br/>PDF dan Excel"]
```

Data disimpan di **Google Sheets** milik perusahaan. Tidak ada server lain yang perlu dibayar.

## 2. Istilah yang sering muncul

| Istilah | Artinya |
|---|---|
| **STO** | Stock Taking / stock opname: menghitung stok fisik |
| **Master** | Daftar stok menurut sistem (kode, nama, batch, lokasi, jumlah) |
| **Batch** | Nomor produksi/kedatangan barang. Boleh kosong |
| **Selisih** | Jumlah fisik dikurangi jumlah sistem |
| **Toleransi** | Batas selisih yang dianggap wajar. Bawaan **2%** |
| **IRA** | Persentase barang yang catatannya akurat (lihat bagian 6) |
| **Hitung ulang** | Barang dengan selisih besar, sebaiknya dihitung lagi sebelum selesai |

## 3. Siapa melakukan apa

| Peran | Tugas |
|---|---|
| **Operator** | Login, menghitung, menekan Selesai, mengunduh PDF/Excel |
| **Admin** | Semua tugas operator, plus: unggah master, kelola akun operator, atur toleransi dan *mode hitung buta*, hapus atau tutup sesi yang macet |

## 4. Cara memakai (operator)

Halaman **Sampling STO** punya tiga langkah:

1. **Pilih gudang** yang akan dihitung.
2. **Pilih mode:**
   - **Semua Item**: menghitung semua barang di master.
   - **Sample Acak**: hanya sebagian barang, dipilih acak menurut persentase.
3. **Mulai.** Ada dua tombol: **Mulai STO** (sendirian) atau **Mulai / Gabung Sesi Bersama** (bersama operator lain, lihat bagian 5).

**Alur kerja operator:**

```mermaid
flowchart TD
    A(["Login"]) --> B["1. Pilih gudang"]
    B --> C["2. Pilih mode<br/>Semua Item atau Sample Acak"]
    C --> D{"3. Mulai"}
    D -->|"Sendiri"| E["Mulai STO"]
    D -->|"Bersama operator lain"| F["Mulai atau Gabung Sesi Bersama"]
    E --> G["Hitung dan isi stok fisik"]
    F --> G
    G --> H{"Ada barang yang<br/>perlu hitung ulang?"}
    H -->|"Ya"| I["Hitung ulang barang itu"]
    I --> G
    H -->|"Tidak"| J["Tekan Selesai STO<br/>baca ringkasan, lalu konfirmasi"]
    J --> K(["Layar hasil:<br/>IRA, PDF, Excel"])
```

Lalu isi **stok fisik** tiap barang:
- Ketik jumlahnya langsung di baris, tekan **Enter** untuk pindah ke barang berikutnya yang belum diisi.
- Barang dikemas per dus atau tersebar di beberapa rak? Pakai ikon **kalkulator** (isi × jumlah + sisa, atau pecah per lokasi).
- Pakai filter **Belum dihitung** atau **Perlu hitung ulang** untuk melihat sisa pekerjaan.
- Barang ditemukan tapi **tidak ada di master**? Pakai **Tambah Batch Baru** (kode sudah ada) atau **Tambah Item Baru** (kode belum ada).

Setelah selesai tekan **Selesai STO**, baca ringkasan (berapa yang belum dihitung, berapa yang perlu hitung ulang), lalu konfirmasi. Dari layar hasil, unduh **PDF** atau **Excel**.

### Arti warna

| Warna | Arti |
|---|---|
| Hijau | Sesuai persis |
| Biru | Ada selisih kecil, masih dalam toleransi |
| Oranye | Selisih besar, atau barang ada tapi tidak tercatat di sistem: **hitung ulang** |
| Merah | Sistem mencatat ada, fisiknya nol (stok hilang total) |

> **Mode hitung buta** (diatur admin): stok sistem **disembunyikan** dari operator. Operator hanya melihat "Tercatat" atau "Perlu Hitung Ulang", jadi tidak bisa menyesuaikan angka dengan sistem.

## 5. Dua cara kerja lain

### Mode Jalan: menghitung sambil berjalan menyusuri rak
Cocok kalau operator tidak mau menelusuri daftar, tapi mencatat apa yang ditemukan.

1. **Cari barang** (kode, nama, atau spesifikasi).
2. **Pilih batch** dari tombol yang tersedia, atau ketik batch baru.
3. **Isi lokasi.** Lokasi terakhir diingat, jadi di rak yang sama tidak perlu mengetik ulang.
4. **Isi jumlah**, tekan Enter.

**Alur Mode Jalan (satu barang = satu putaran):**

```mermaid
flowchart TD
    A["1. Cari barang<br/>kode, nama, atau spesifikasi"] --> B["2. Pilih atau ketik batch"]
    B --> C["3. Isi lokasi<br/>(lokasi terakhir diingat)"]
    C --> D["4. Isi jumlah lalu Enter"]
    D --> E["Tersimpan"]
    E --> A
```

Yang perlu diketahui:
- Lokasi atau batch yang tidak ada di master otomatis tercatat sebagai **temuan baru**.
- Mengisi lokasi yang sama dua kali **menambah** hitungan (misalnya dua palet).
- Selisih dihitung **per kode+batch** (jumlah semua lokasi dibandingkan jumlah stok sistem semua lokasi). Barang yang cuma pindah rak tidak dianggap hilang.
- Tombol **Belum ditemukan** menampilkan barang yang belum dicatat.

### Sesi Bersama: beberapa HP menghitung gudang yang sama
Untuk gudang besar yang dihitung 2 operator atau lebih sekaligus.

1. Operator pertama menekan **Mulai / Gabung Sesi Bersama**.
2. Operator lain membuka layar Sampling STO, lalu menekan **Gabung** pada banner "Sesi bersama sedang berjalan". (Kalau menekan tombol Mulai saat sesi sudah ada, aplikasi bertanya dulu sebelum menggabungkan.)
3. Semua menghitung bebas dengan Mode Jalan.
4. Hanya **Admin** yang bisa menekan **Selesai**. HP lain otomatis pindah ke layar hasil.

**Contoh:** Ani menghitung kayu batch B1 di rak R1 sebanyak 60. Budi menghitung barang yang sama di rak yang sama sebanyak 30. Di semua HP total tampil **90**, dan catatannya menyebut "ani 60 + budi 30".

**Alur Sesi Bersama (contoh Ani dan Budi):**

```mermaid
sequenceDiagram
    autonumber
    participant A as HP Ani (pembuat)
    participant S as Server (Google Sheets)
    participant B as HP Budi
    A->>S: Mulai Sesi Bersama
    S-->>A: Sesi dibuat
    B->>S: Cek sesi di gudang ini
    S-->>B: Ada sesi milik Ani
    B->>S: Gabung
    A->>S: Kirim hitungan Ani - kayu B1 rak R1 = 60
    B->>S: Kirim hitungan Budi - kayu B1 rak R1 = 30
    loop setiap 5 sampai 10 detik
        A->>S: Ambil hitungan terbaru
        B->>S: Ambil hitungan terbaru
    end
    Note over A,B: Kedua HP menjumlahkan 60 + 30 = 90
    A->>S: Selesai (khusus Admin)
    S-->>B: Sesi ditutup
    Note over B: HP Budi pindah ke layar hasil
```

**Aturan penting:**
- Tiap operator hanya bisa mengubah hitungannya **sendiri**, jadi tidak saling menimpa.
- Bar di atas layar menunjukkan siapa yang aktif dan status kirim: ✓ tersinkron, ⏳ menunggu kirim, ⚠ offline.
- Satu gudang hanya punya **satu** sesi bersama aktif.
- Sebelum Selesai, pastikan semua HP berstatus ✓ tersinkron. Hitungan yang belum terkirim saat sesi ditutup **tidak ikut**.
- Selama sesi berjalan, tombol export disembunyikan sampai sesi selesai.
- Sesi yang terlupa bisa **ditutup tanpa hasil** oleh pembuat atau admin (hitungan di sesi itu tidak dipakai).
- Hanya mode hitung penuh. Sampel acak tidak tersedia.

## 6. Cara menilai: selisih dan IRA

| Kondisi | Status | Hitung ulang? |
|---|---|:--:|
| Sistem 0, fisik lebih dari 0 | Stok tak tercatat | Ya |
| Sistem lebih dari 0, fisik 0 | Stok hilang total | Ya |
| Fisik sama dengan sistem | Sesuai | Tidak |
| Selisih ≤ toleransi (bawaan 2%) | Dalam toleransi | Tidak |
| Selisih > toleransi | Perlu hitung ulang | Ya |

**Diagram penilaian satu barang:**

```mermaid
flowchart TD
    A["Satu barang sudah dihitung"] --> B{"Sistem = 0<br/>dan fisik lebih dari 0?"}
    B -->|"Ya"| R1["ORANYE: Stok tak tercatat<br/>hitung ulang"]
    B -->|"Tidak"| C{"Sistem lebih dari 0<br/>dan fisik = 0?"}
    C -->|"Ya"| R2["MERAH: Stok hilang total<br/>hitung ulang"]
    C -->|"Tidak"| D{"Fisik = sistem?"}
    D -->|"Ya"| R3["HIJAU: Sesuai"]
    D -->|"Tidak"| E{"Selisih persen<br/>sama atau di bawah toleransi?"}
    E -->|"Ya"| R4["BIRU: Dalam toleransi"]
    E -->|"Tidak"| R5["ORANYE: Perlu hitung ulang"]
    classDef oranye fill:#FED7AA,stroke:#EA580C,color:#7C2D12
    classDef merah fill:#FECACA,stroke:#DC2626,color:#7F1D1D
    classDef hijau fill:#BBF7D0,stroke:#16A34A,color:#14532D
    classDef biru fill:#BFDBFE,stroke:#2563EB,color:#1E3A8A
    class R1,R5 oranye
    class R2 merah
    class R3 hijau
    class R4 biru
```

**IRA** = (jumlah barang *Sesuai* + *Dalam toleransi*) ÷ jumlah barang yang **sudah dihitung** × 100.
Contoh: 20 barang dihitung, 19 sesuai atau dalam toleransi → IRA **95%**. Barang yang belum dihitung tidak masuk hitungan, dan bila belum ada yang dihitung IRA tampil "–".

## 7. Kalau sinyal putus

- Setiap angka disimpan **di HP lebih dulu**, baru dikirim ke server. HP mati atau sinyal hilang tidak membuat hitungan lenyap.
- Saat sinyal kembali, data terkirim otomatis. Banner peringatan muncul begitu HP offline.
- Sesi yang belum selesai bisa dilanjutkan (dari banner **Lanjutkan**), bahkan tanpa jaringan.
- Sesi yang sudah **Selesai** tidak bisa kembali menjadi draft.
- Hasil sesi yang besar otomatis dikompresi (`__v: 2`) dan dipecah ke beberapa kolom di Sheets (hingga 60 kolom, maksimal sekitar 2.880.000 karakter).

**Diagram penyimpanan data:**

```mermaid
flowchart TD
    A["Angka diketik"] --> B["1. Simpan di HP dulu"]
    B --> C{"Ada sinyal?"}
    C -->|"Ya"| D["2. Kirim ke server"]
    C -->|"Tidak"| G["Masuk antrean di HP"]
    D --> E{"Berhasil?"}
    E -->|"Ya"| F(["Tersinkron"])
    E -->|"Tidak"| G
    G --> H["Sinyal kembali:<br/>kirim otomatis"]
    H --> D
    classDef ok fill:#BBF7D0,stroke:#16A34A,color:#14532D
    class F ok
```

**Pasang di layar utama HP:** buka aplikasi di Chrome (Android) atau Safari (iPhone), pilih menu → **Tambahkan ke layar utama**. Setelah dipasang, aplikasi, library Excel, dan PDF tersimpan di HP sehingga tetap bisa dibuka tanpa internet.

---

## 8. Untuk admin: format master (Excel)

Satu baris = satu kombinasi **kode + batch + lokasi**. Nama kolom harus persis:

| Kolom | Wajib | Isi |
|---|:--:|---|
| `Material Code` | ✔ | Kode barang |
| `Material Name` | ✔ | Nama barang |
| `Spesifikasi` |  | Ukuran/spesifikasi |
| `Kategori` |  | Kategori barang (untuk filter dashboard) |
| `Tanggal Kedatangan` |  | Tanggal barang datang |
| `Batch` |  | Nomor batch (boleh kosong) |
| `Lokasi` |  | Rak/lokasi (boleh kosong saat upload, bisa dilengkapi saat hitung STO) |
| `Stok Inventory` | ✔ | Stok sistem, **angka** |
| `Unit` | ✔ | Satuan (PCS, KG, LBR, dst.; nilai berupa angka/dimensi seperti `450` atau `10000m` akan diberi peringatan saat preview) |
| `Supplier` |  | Pemasok |

Template bisa diunduh di menu **Upload**. Empat kolom wajib tidak boleh kosong dan stok harus angka. Pada mode hitung buta (*Blind Count*), Excel berfungsi sebagai database referensi barang (`kode`, `nama`, `spesifikasi`, `jumlah`, `unit`), sedangkan **`Batch` dan `Lokasi` sengaja opsional** karena ditambahkan operator langsung dari fisik barang di lapangan saat STO aktual. Isi sel yang diawali `=`, `+`, `-`, atau `@` diamankan otomatis.

## 9. Untuk admin: memasang

### Backend (Google Apps Script)
1. **Salin dulu spreadsheet** untuk uji coba, jangan langsung di data produksi.
2. Buka **Extensions → Apps Script**, tempel seluruh isi `Code.gs` (satu file saja, Sesi Bersama sudah di dalamnya).
3. Buat admin pertama: di fungsi `ADMIN_createFirstAdmin()` **ganti password** (minimal 8 karakter), lalu **Run** satu kali.
4. **Deploy → New deployment → Web app.** *Execute as:* Me, *Who has access:* Anyone. Salin URL yang berakhiran `/exec`.
5. Untuk update berikutnya: **Deploy → Manage deployments → Edit → New version**. URL tidak berubah.
6. Disarankan: pasang trigger harian untuk `cleanupExpiredTokens()`.

### Aplikasi (frontend)
1. Atur URL `/exec` deployment Apps Script Anda pada `js/core/config.js` (atau isi di menu Pengaturan → Cloud Sync URL).
2. Taruh isi repo di hosting statis, misalnya **GitHub Pages** (Settings → Pages, branch `main`), atau jalankan sendiri: `npm install` lalu `npm start` (server Express di port 3000).
3. Setiap rilis, **naikkan nama cache di `sw.js`** (`sto-app-vX.Y.Z`) supaya HP mengambil versi baru.

### Akun dan keamanan
- Password disimpan terenkripsi (SHA-256 + salt). Login berlaku 24 jam. Lima kali salah, akun terkunci 5 menit.
- **Wajib** ganti password bawaan admin, dan batasi siapa yang boleh membuka spreadsheet (sheet `_Users` berisi hash password).

---

## 10. Jika ada masalah

| Yang terlihat | Penyebab | Yang dilakukan |
|---|---|---|
| "Sesi login habis" | Login lebih dari 24 jam | Login ulang. Hitungan aman di HP |
| "Server sedang sibuk" | Banyak HP mengirim bersamaan | Tunggu, dicoba ulang otomatis |
| "Tersimpan lokal, akan disinkron" | Sinyal lemah atau putus | Pastikan sinyal, terkirim otomatis |
| Tampilan masih versi lama | Cache HP | Tutup aplikasi lalu buka lagi (cek nama cache di `sw.js` sudah naik) |
| Tidak bisa memulai sesi bersama | Sudah ada sesi lama di gudang itu | Gabung ke sesi itu, atau admin menutup/menghapusnya |
| Hitungan teman tidak muncul | HP-nya di latar belakang | Buka aplikasi di layar depan, sinkron dalam beberapa detik |
| Lupa password admin | | Ubah password di `ADMIN_resetPassword()` lalu Run |

**Batas yang perlu diketahui:** sinkron antar HP memakai pengecekan berkala (5–10 detik), bukan seketika. Nyaman untuk sekitar 2–8 HP bersamaan. Ukuran hasil satu sesi maksimal sekitar 2.880.000 karakter (otomatis dipecah hingga 60 kolom di Google Sheets).

---

## 11. Isi repositori

| Berkas / Folder | Fungsi |
|---|---|
| `index.html`, `offline.html` | Kerangka SPA dan halaman fallback offline |
| `styles/app.css` | Stylesheet aplikasi (tema terang/gelap, responsif mobile & desktop) |
| `js/core/`, `js/features/` | Modul frontend (konfigurasi, storage, API, proyeksi, sampling, mutasi, laporan, dashboard, events) |
| `Code.gs` | Backend Google Apps Script (login, data, sesi, mutasi, Sesi Bersama) |
| `sw.js`, `manifest.json`, `*.png`, `icon.svg` | Konfigurasi PWA dan dukungan offline |
| `xlsx.min.js`, `xlsx-worker.js`, `jspdf.min.js` | Library & worker import/export Excel serta PDF |
| `server.js`, `package.json` | Server Express lokal & skrip npm (`lint`, `test`, `start`) |
| `tests/` | Test runner otomatis (`tests/run.js`) dan fixture uji |
| `AGENT.md` | Panduan rekayasa & aturan teknis aktif |
| `docs/` | Dokumentasi UI/UX, audit, dashboard, dan arsip (`docs/README.md`) |

**Sheet di Google Sheets:** satu sheet per gudang (isi master), ditambah `_Sessions` (hasil sesi), `_Counts` (hitungan Sesi Bersama), `_Users` dan `_Tokens` (akun dan login).

## 12. Riwayat versi singkat

| Versi | Perubahan utama |
|---|---|
| 4.43 | **Mode Jalan** dan selisih per kode+batch |
| 4.45 | **Sesi Bersama** (banyak HP) |
| 4.46–4.47 | Selesai lebih aman (menolak bila ada catatan lebih baru), akun sama di 2 HP tidak saling menimpa, tambah item baru jadi catatan sesi |
| 4.48–4.50 | Rincian hitungan per operator, konfirmasi sebelum gabung, hasil memakai master terbaru, tutup sesi terlupa, jam selesai sama di semua HP, tanggal tidak lagi "Invalid Date" |
| 4.51 | Alur STO tiga langkah yang jelas, **PWA** (pasang di HP, offline), tema warna baru, data sesi besar dipecah otomatis, dokumen UI/UX |
| 5.0–5.3 | Mutasi harian + proyeksi `cutOffAt`, Blind Count ketat, validasi Tag STO, dashboard 3 tingkat bebas duplikasi, panel aktivitas petugas ringkas default, *smooth polling* + *scroll anchor*, deteksi & peringatan `Unit` ambigu saat upload, kompresi `__v: 2` hingga 60 kolom, serta dokumentasi `docs/PRD.md` & `docs/DATA_CONTRACT.md` |

---

*Pertanyaan atau saran perbaikan: buat issue di repositori ini.*
