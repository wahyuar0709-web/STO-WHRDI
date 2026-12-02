# 04. Arah Desain Terpilih (Design Direction)

> **Landasan Keputusan:** Seluruh keputusan arah desain di bawah ini diturunkan langsung dari temuan audit pada `01_UI_UX_AUDIT.md`, riset referensi pada `02_UI_UX_RESEARCH.md`, serta perbandingan terbobot pada `03_UI_UX_COMPARISON.md`.

---

## 1. Evaluasi Pendekatan Desain (Mengapa Tidak Mengikuti Tren Secara Mentah)

Sebelum menetapkan arah utama, seluruh pendekatan desain umum dievaluasi terhadap realitas pengguna **RDI-STO** (operator gudang dengan smartphone di satu tangan + admin gudang di desktop/tablet) dan arsitektur **vanilla HTML/CSS/JS offline PWA**:

| Pendekatan Desain | Evaluasi untuk RDI-STO | Keputusan |
| :--- | :--- | :--- |
| **Operational Industrial SaaS + Mobile-First Touch Ergonomics** *(Hibrida Terarah)* | Menggabungkan kejelasan angka, tabel, dan badge semantik dari alat industri/ERP dengan ergonomi sentuh satu tangan di ponsel. Ringan di GPU Android kelas menengah dan mudah dikelola lewat CSS tokens. | **DIPILIH** |
| **Modern Minimalist** | Bersih dan minim distraksi, namun jika terlalu minimalis berisiko menyembunyikan indikator status kritis (`criticalShort`, `offline`, `dirty`) yang wajib terlihat sekilas di gudang. | Diadopsi sebagian (kebersihan ruang) |
| **Premium SaaS** | Bagus untuk desktop/admin, tetapi sering mengandalkan ruang kosong besar, tipografi hero dekoratif, dan kartu pemasaran yang memboroskan layar ponsel `360px`. | Diadopsi untuk layout desktop admin |
| **Material Design 3** | Sangat kuat pada pola adaptasi layar (*Bottom Nav* → *Navigation Rail*), *tonal elevation* mode gelap, dan target sentuh `48dp`. | **Pilar utama adaptasi & mode gelap** |
| **iOS-inspired Design (HIG)** | Unggul pada ergonomi ibu jari, *bottom sheet* untuk layar kecil, dan kejelasan hierarki daftar. | **Pilar utama interaksi mobile** |
| **Data-driven Interface** | Sangat tepat untuk pembacaan IRA%, stok sistem vs fisik, dan selisih menggunakan `tabular-nums`. | **Pilar utama tampilan angka & laporan** |
| **Industrial Dashboard** | Tegas, kontras tinggi, status semantik jelas — cocok untuk gudang, tetapi versi klasiknya terlalu padat untuk input satu tangan di ponsel. | Diadopsi untuk warna semantik & tabel |
| **Dashboard-centric Design** | Terlalu menonjolkan grafik/KPI di Beranda sehingga menunda aksi utama operator (*Mulai / Lanjutkan STO*). | Ditolak sebagai fokus utama Home |
| **Bento Grid** | Menarik untuk halaman portofolio/ikhtisar statis, namun kotak grid asimetris memecah alur pemindaian baris barang & selisih. | Ditolak |
| **Glassmorphism** | Efek `backdrop-filter: blur` berat di Android lama, menurunkan kontras teks di pencahayaan gudang yang silau/redup, dan membuang baterai. | **Ditolak** (termasuk menghapus blur berlebih di nav) |
| **Neumorphism** | Kontras rendah, batas tombol samar, dan gagal memenuhi WCAG AA di layar ponsel lapangan. | **Ditolak** |
| **Editorial Design** | Tipografi serif/majalah dan ruang putih lebar tidak cocok untuk kerja hitung stok cepat dan tabel SKU. | **Ditolak** |

---

## 2. Arah Desain Utama: *"Operational Industrial SaaS + Mobile-First Touch Ergonomics"*

### Mengapa Arah Ini Paling Tepat?
1. **Menghapus estetika "Consumer Fintech / Mobile Banking" yang salah konteks:** Saat ini `RDI-STO` menggunakan latar lingkaran mengambang (`floatBg`), tombol FAB berdenyut (`fabPulse`), kartu ala rekening bank (`bank-card`), dan ikon pelangi 4 warna (`nth-child(4n)`). Alat kerja gudang membutuhkan **ketenangan visual** agar mata langsung menangkap dua hal: **item mana yang harus dihitung** dan **item mana yang selisih**.
2. **Satu sistem, dua bentuk alami (Mobile vs Desktop):** Di ponsel (`< 768px`), antarmuka berperilaku seperti alat bantu lapangan satu tangan (mirip *Shopify POS Stock Counts* + *Odoo Barcode*). Di tablet/desktop (`>= 768px`), ruang terbuka otomatis hingga `1120px` dengan *Navigation Rail* di sisi kiri dan tata letak multi-kolom/tabel (mirip *IBM Carbon* / *SAP Fiori*).
3. **Ramah performa & offline CSP:** Tanpa efek blur berat, tanpa animasi tak henti, dan tanpa dependensi eksternal yang diblokir CSP (`font-src 'self' data:`).

---

## 3. Visual Identity

### A. Design Philosophy
> **"Clarity First, Zero Decorative Noise, Thumb-Ready on Floor, Precision-Ready on Desk."**
Setiap piksel pada layar harus membantu salah satu dari tiga hal: **(1) Orientasi** (di gudang & mode mana saya sekarang?), **(2) Eksekusi** (mengisi qty/lokasi/batch secepat mungkin), atau **(3) Verifikasi** (melihat selisih, status sinkronisasi, dan bukti laporan).

### B. Strategi Warna (60-30-10 Terkendali)
- **60% Kanvas & Permukaan Netral Dingin (*Operational Slate*):**
  - Light mode: kanvas `#F4F6FA`, kartu permukaan putih bersih `#FFFFFF`, permukaan sekunder `#F8FAFC` dengan garis batas tipis namun tegas (`#DCE3EE`).
  - Dark mode (untuk lorong gudang redup / kerja malam): **tonal layering**, bukan hitam pekat atau biru terang nyasar — kanvas `#0F141E`, kartu level 1 `#171F2E`, kartu level 2 `#1F293B`, batas jelas `#2C384E`.
- **30% Hierarki Teks & Struktur Kontras Tinggi:**
  - Seluruh teks label, sub-judul, cap waktu, dan placeholder wajib memenuhi rasio kontras **minimal 4.5:1 (WCAG AA)**. Tidak ada lagi abu-abu pucat `2.3:1` (`--tx3` lama).
- **10% Warna Aksi Primer & Status Semantik Murni:**
  - **Primer Tunggal:** Precision Operational Blue (`#0A5DB0` di Light, `#4BA3FF` di Dark) — hanya untuk CTA utama, tab aktif, dan fokus.
  - **Status Semantik Ketat (Warna tidak boleh dipakai sekadar hiasan pelangi):**
    - **Match / Tersinkron / Aman (`Emerald`):** `#047857` (Light) / `#34D399` (Dark).
    - **Selisih Minor / Draft Lokal / Perhatian (`Amber`):** `#B45309` (Light) / `#FBBF24` (Dark).
    - **Selisih Major / Kurang Kritis / Error / Offline (`Crimson`):** `#B91C1C` (Light) / `#F87171` (Dark).
    - **Item Tidak Tercatat / Baru (`Violet`):** `#6D28D9` (Light) / `#A78BFA` (Dark) — dibedakan dengan teks & ikon, bukan hanya warna.

### C. Typography
- **Batasan Teknis (Fakta CSP `index.html:13`):** Kebijakan keamanan aplikasi saat ini menetapkan `font-src 'self' data:`. Oleh karena itu, font **tidak boleh** dimuat dari CDN eksternal agar tidak terblokir CSP maupun gagal saat offline.
- **Keluarga Font:** Tetap memakai *Native System Sans Stack* (`-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`) yang tajam dan nol latency, serta *Monospace* untuk kode SKU/lokasi/batch bila diperlukan. *(Catatan opsional fase lanjut: jika diinginkan keseragaman lintas OS, font `.woff2` seperti `Plus Jakarta Sans` + `JetBrains Mono` dapat di-bundle secara lokal di root agar tetap memenuhi `'self'`).*
- **Aturan Angka (`tabular-nums`):** Seluruh angka qty sistem, qty fisik, selisih, persentase IRA, dan tabel riwayat wajib memakai `font-variant-numeric: tabular-nums` agar kolom angka sejajar vertikal.
- **Batas Bawah Ukuran Font:** Minimum `12px` (`0.75rem`) untuk metadata/badge/label terpadat. Menghapus seluruh ukuran mikro `8.5px–10px` yang ditemukan di audit.

### D. Iconography
- Mempertahankan SVG inline berkarakter *clean stroke* (`stroke-width: 1.75` hingga `2`, `round` cap/join) agar tetap bebas dependensi eksternal dan bekerja penuh secara offline.
- Ikon **hanya digunakan sebagai penjelas fungsi/status** (mis. ikon cek untuk *Match*, segitiga untuk *Major/Minor*, kalkulator untuk *Kemasan*, cloud/wifi untuk *Sinkronisasi*). Menghilangkan blok ikon dekoratif warna-warni berulang pada menu daftar.

### E. Border & Radius System
- Mengganti tampilan balon fintech (`24px–30px`) menjadi radius struktural terukur:
  - Input, chip, tombol kecil: `8px`
  - Tombol utama & sub-kartu: `10px`
  - Kartu utama & panel: `14px`
  - Modal / Bottom Sheet: `18px`
- Menghilangkan kebiasaan `border-left: 4px solid ...` bertumpuk di kartu dalam kartu; menggantinya dengan indikator status ringkas (badge kombinasi **ikon + label + warna**) dan *border* tipis `1px` yang bersih.

### F. Elevation & Shadow
- **Light Mode:** Mengutamakan **garis batas tipis (`1px solid var(--bdr)`)** + bayangan lembut sangat tipis (`0 1px 2px rgba(15,30,51,0.05)`) untuk kartu reguler; bayangan sedang hanya untuk header/sticky bar/modal (`0 8px 24px rgba(15,30,51,0.12)`).
- **Dark Mode:** **Tanpa drop-shadow buram** untuk kartu; pembedaan level memakai pergeseran warna permukaan (*tonal elevation*) + border `1px` dengan kontras lembut.

### G. Spacing System
- Menggunakan skala berbasis kelipatan **4px** (`4, 8, 12, 16, 20, 24, 32px`), dengan jarak antar kartu minimal `12px` agar di layar ponsel jari tidak salah menyentuh baris di sebelahnya.

---

## 4. UX Architecture

### A. Information Architecture (Penyederhanaan Struktur)
Menyelesaikan duplikasi 3 jalur navigasi yang ditemukan pada audit:
1. **Navigasi Utama (Hanya 4 Tujuan Inti — role-aware):**
   - **Beranda (`Home`):** Ringkasan gudang aktif, status sinkronisasi, **banner lanjutkan sesi yang sedang berjalan** (prioritas #1), dan aksi cepat `Mulai STO`. *(Menghapus daftar "Menu Utama" yang menduplikasi navigasi dan kotak "Status Sistem" statis).*
   - **Hitung Stok (`Sampling STO`):** Pusat aktivitas inti (Setup mode → Hitung Biasa / Mode Jalan / Sesi Bersama → Review Selisih & Export).
   - **Gudang & Data (`Gudang`):** Mengelola gudang/sheet + akses terintegrasi ke **Upload Master Excel** (terlihat bagi Admin, atau tersembunyi rapi sesuai hak akses).
   - **Riwayat (`Riwayat`):** Pencarian arsip sesi, buka detail selisih, lanjutkan draft, atau export ulang PDF/Excel.
2. **Pengaturan & Profil (`Setting`):**
   - Pada **Desktop Rail**, diletakkan di bagian bawah rail sebagai utilitas sekunder.
   - Pada **Mobile Bottom Nav**, tetap dapat berupa 4 tab utama + 1 tab `Setting` (5 tab sejajar tanpa FAB raksasa berdenyut yang menutupi garis nav), **dan ikon lonceng "Menu Cepat" di header Home dihapus atau diganti murni menjadi tombol utilitas cepat yang tidak menduplikasi Pengaturan** (mis. indikator status koneksi + toggle Mode Malam 1-ketuk di header).

### B. Navigation Hierarchy (Adaptif Mobile vs Desktop)
- **Mobile (`< 768px`):**
  - Header atas ringkas (nama gudang aktif + tombol ganti gudang/koneksi + toggle Mode Malam) — tinggi hemat agar konten langsung tampil *above the fold*.
  - **Bottom Navigation Bar** melekat rapi di bawah (`height: 60px + env(safe-area-inset-bottom)`), maksimal 5 item sejajar datar tanpa animasi berdenyut.
  - Saat mode aktif menghitung (**Sampling Active / Mode Jalan**), Bottom Nav tetap rapi atau dapat disembunyikan saat keyboard fokus agar tidak menyempitkan area input, dengan tombol **Back / Selesai** yang selalu jelas.
- **Tablet & Desktop (`>= 768px`):**
  - **Left Navigation Rail** permanen di kiri (`76px` ikon+label pada tablet `768–1023px`, `232px` sidebar penuh pada desktop `>= 1024px`).
  - Konten utama memanfaatkan lebar hingga `1120px` (tidak lagi dikunci di `480px`), dilengkapi top bar halaman yang rapi.

### C. User Journey Utama (Efisiensi Langkah)

#### Alur 1: Operator Lapangan (Mobile-First)
1. Buka aplikasi → langsung melihat gudang aktif & **1 tombol utama `"Lanjutkan Sesi STO"`** (jika ada draft/sesi aktif) atau **`"Mulai Hitung Stok"`**.
2. Pilih Mode (`Full Count` / `Sample` / `Sesi Bersama`) → pilih **Mode Biasa** atau **Mode Jalan**.
3. Di **Mode Jalan**: ketik kode/scan Bluetooth (fokus otomatis terjaga) → pilih barang atau tambah item tak tercatat → isi Qty langsung atau ketuk tombol **Kalkulator (`≥44px`)** → Simpan → fokus otomatis kembali siap memindai barang berikutnya, progres bar atas bertambah instan.
4. Selesai hitung → masuk tahap **Ringkasan & Review Selisih** (filter cepat "Hanya Selisih" / "Perlu Hitung Ulang") → ketuk **`Kunci & Selesai STO`** → layar hasil bersih dengan aksi primer **`Export PDF`** & **`Export Excel`**.

#### Alur 2: Admin Gudang (Desktop/Laptop)
1. Masuk di desktop dengan Sidebar kiri + area kerja `1120px`.
2. Buka **Gudang & Data → Upload Master**: seret & jatuhkan file `.xlsx` ke zona dropzone yang **benar-benar berfungsi** (`dragover`/`drop`), lihat tabel pratinjau lebar penuh (tanpa potong kolom sempit), lalu Push ke Cloud.
3. Pantau **Sesi Bersama** atau **Riwayat**: lihat tabel riwayat multi-kolom (Tanggal, Gudang, Operator, IRA%, Selisih Major, Aksi), klik satu baris untuk membuka drawer/modal rincian lebar dengan filter selisih dan ekspor laporan.

### D. Interaction & Motion Principles
- **Hapus seluruh animasi tanpa tujuan fungsional:** Hapus `floatBg`, `pulseDot`, `fabPulse`, dan jeda berurutan `riseIn` `250ms` saat ganti tab.
- **Transisi cepat & sopan:** Pergantian halaman maksimal `120ms` opacity fade (atau `0ms` bila `@media (prefers-reduced-motion: reduce)` aktif).
- **Feedback tanpa memblokir:** Simpan autosave ditunjukkan dengan indikator mikro stabil (`Tersimpan 14:02` / `Menunggu Sinyal`), bukan pop-up yang mengganggu ritme ketik operator.
