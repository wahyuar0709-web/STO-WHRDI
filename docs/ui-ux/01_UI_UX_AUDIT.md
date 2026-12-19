# 01. Audit UI/UX Aplikasi Saat Ini (RDI-STO v4.51)

> **Catatan Metodologi:** Seluruh temuan dalam dokumen ini didasarkan pada pemeriksaan langsung terhadap source code aplikasi (`index.html`, `Code.gs`, `manifest.json`, `sw.js`, `server.js`). Bagian akhir memisahkan secara tegas antara **Fakta Hasil Audit**, **Asumsi Operasional**, dan **Daftar Masalah Berdasarkan Prioritas**.

---

## 1. Identifikasi Aplikasi & Arsitektur Teknis (Fakta)

- **Nama & Versi:** `RDI-STO` v4.51 (*Warehouse Stock Taking*).
- **Jenis Aplikasi:** Progressive Web App (PWA) *offline-first* berbasis Single-Page Application (`index.html` ~6.200 baris vanilla HTML/CSS/JS) dengan library klien `xlsx.min.js` (SheetJS) dan `jspdf.min.js` (jsPDF), dilayani oleh static Express server (`server.js`), dan terhubung ke backend **Google Apps Script + Google Sheets** (`Code.gs`).
- **Tujuan Utama:** Melakukan penghitungan fisik stok barang gudang (*Stock Take Opname / Cycle Counting*), membandingkan stok fisik vs stok sistem, menghitung metrik **IRA (Inventory Record Accuracy)** serta klasifikasi selisih berbasis toleransi (`match`, `minor`, `major`, `unrecorded`, `criticalShort`), dan menghasilkan laporan PDF/Excel serta arsip riwayat di Google Sheets.

---

## 2. Target Pengguna & Perilaku Lapangan

### Target Pengguna (Fakta dari Kode Role & Alur)
1. **Operator Gudang (`role: 'operator'`):** Menghitung fisik stok di rak gudang (mode tunggal, **Mode Jalan**, atau **Sesi Bersama** multi-HP), memakai kalkulator kemasan (`dus × isi + eceran`), menangani item/batch baru di lapangan, dan menyinkronkan data saat sinyal naik-turun.
2. **Admin / Supervisor (`role: 'admin'`):** Mengelola akun operator (`page-admin-users`), mengelola daftar gudang & sheet (`page-accounts`), mengunggah master Excel (`page-upload`), meninjau riwayat & selisih (`page-history`), mengontrol toleransi / mode buta (`page-settings`), serta berhak menghapus sesi draft atau menutup paksa Sesi Bersama.

### Perilaku & Konteks Penggunaan (Asumsi Operasional)
- Operator bekerja sambil berdiri/berjalan di lorong gudang dengan pencahayaan bervariasi (sering redup di rak dalam atau silau di area *loading dock*).
- Pengoperasian sering dilakukan **satu tangan** pada smartphone Android/iOS, terkadang terburu-buru atau dengan tangan berdebu/bersarung tangan.
- Koneksi Wi-Fi/seluler di dalam gudang rak baja cenderung tidak stabil (*intermittent*).
- Admin gudang/supervisor sering mengecek hasil, mengunggah file Excel master, atau mengekspor laporan di **laptop/desktop** atau tablet.

---

## 3. Fitur, Struktur Halaman & Alur Navigasi (Fakta)

### Struktur Halaman
1. `#login-overlay`: Layar masuk (Username, Password, opsi ubah URL server).
2. `#page-home`: Header gradien gaya *mobile banking* ("Halo, user"), kartu ringkasan gudang aktif (`bank-card` dengan 3 metrik: Cloud, Sesi STO, Total Gudang), CTA utama `"Mulai Hitung Stok (STO)"`, daftar `"Menu Utama"`, dan `"Status Sistem"`.
3. `#page-accounts`: Daftar tile gudang + tambah gudang + pintasan upload Excel.
4. `#page-upload`: Bar gudang aktif, download template Excel, zona upload (`onclick` + teks drag & drop), hasil validasi struktur kolom, dan tombol push ke cloud.
5. `#page-sampling`:
   - Sebelum mulai: Langkah 1 pilih/ganti gudang, banner lanjutkan sesi lokal/server/bersama, Langkah 2 pilih mode (Full Count / Sample Acak / Sesi Bersama).
   - Saat aktif: Bar Sesi Bersama (`#sh-bar`), 3 kartu metrik (Total Item, Terisi, IRA / Perlu Ulang), status autosave, toggle **Mode Jalan**, filter pencarian & lokasi, chip status (`Semua`, `Belum dihitung`, `Perlu hitung ulang`), daftar grup item atau tampilan Mode Jalan (`#wk-entry` + `#wk-log`), tombol `Selesai STO`, `Export PDF`, `Export Excel`.
   - Setelah selesai (`#sampling-result-wrap`): Ringkasan hasil, daftar 15 selisih teratas, tombol export, dan mulai sesi baru.
6. `#page-history`: Pencarian riwayat sesi gudang aktif + kartu sesi (Lanjutkan / Lihat Rincian / Export PDF / Export Excel).
7. `#page-settings` & `#page-admin-users`: Test koneksi, Download template, Backup manual Push/Pull gudang, Pengaturan umum (Perusahaan, Nama Pengguna, Toleransi %, Mode Hitung Buta), info akun/admin/logout, info versi, dan tombol Install PWA.
8. **Modal & Overlay:** Menu Cepat (`#modal-settings` dengan toggle Mode Malam), Panduan iOS, Tambah Gudang, Tambah Item Baru, Rincian Sesi, Konfirmasi (`#modal-confirm`), dan Kalkulator Kemasan + Multi-Lokasi (`#modal-calc`).

### Pola Navigasi Saat Ini
- **Bottom Navigation Bar** melayang (`max-width: 456px`) dengan 5 slot: `Home`, `Gudang`, FAB tengah `Mulai STO`, `Riwayat`, `Setting`.
- **Navigasi duplikat di Home:** Menu Utama mengulang `Kelola Gudang`, `Sampling STO`, `Pengaturan` (+ `Upload Master`), sementara ikon lonceng di kanan atas Home membuka modal `"Menu Cepat"` yang kembali berisi `Pengaturan`, `Download Template`, dan `Mode Malam`.

---

## 4. Audit Masalah UI/UX Berdasarkan Prioritas

### A. CRITICAL (Menghambat penggunaan, merusak keterbacaan/fungsi inti)

1. **Desktop Viewport Collapse (`480px` Kotak Sempit di Layar Besar)** — *Fakta (`index.html` baris 68–72, 508–513)*
   - `.app-wrap` dikunci `max-width: 480px; margin: 0 auto`, dan `.bottom-nav` tetap mengambang di bawah layar desktop dengan tombol FAB berdenyut.
   - Admin yang mengunggah master Excel, meninjau ratusan baris selisih, atau mengelola operator di laptop/PC dipaksa memakai antarmuka ponsel sempit dengan ~65% lebar layar terbuang kosong.
2. **Kontras Warna Teks Sekunder Gagal WCAG AA & Ukuran Font Terlalu Kecil** — *Fakta (`index.html` baris 26, 83, 110, 149, 297, 301, 389)*
   - Token `--tx3` (`#98A5B8` / `#9AABC4`) di atas `--card` (`#FFFFFF`) atau `--bg` (`#EAF3FD`) menghasilkan rasio kontras sekitar **2,3:1 – 2,5:1** (jauh di bawah standar minimum WCAG AA `4.5:1` untuk teks normal).
   - Dipakai secara luas pada label stat (`overview-stat-label` ukuran `9px`), label tab navigasi bawah (`9.8px`), sub-label kartu (`smp-info-chip .lbl` `8.5px`), cap waktu, dan status "Belum Diisi". Di lorong gudang yang terang atau redup, teks ini sangat sulit terbaca.
3. **"Split-Brain" Kontras pada Mode Malam (`body.dark`)** — *Fakta (`index.html` baris 37–49, 228, 379, 459)*
   - `.wk-toggle.on` memaksa `background: linear-gradient(135deg,#E3F0FE,#F3F9FF)` meskipun `body.dark` aktif, membuat latar tetap putih kebiruan terang sementara warna teks `--blue` berubah menjadi biru terang `#3B9BF0` dan teks sekunder menjadi terang.
   - Warna border & status tertentu masih *hardcoded* untuk mode terang (mis. `#D6E7FA` pada `.template-col`, `#FCA5A5` pada `.error-box`, `#B45309` pada banner teks peringatan inline, `#0F1E33` pada kalkulator).
4. **Klaim "Drag & Drop" di Halaman Upload Tidak Berfungsi (Dead Affordance)** — *Fakta (`index.html` baris 891–893)*
   - Area `.upload-zone` menampilkan teks `"Atau drag & drop file di sini"`, namun tidak memiliki event listener `dragover` maupun `drop`. Jika pengguna desktop menyeret file Excel ke area tersebut, browser akan membuka/mengunduh file itu sebagai tab baru alih-alih memproses upload.

### B. HIGH (Mengganggu alur penggunaan, efisiensi, dan aksesibilitas lapangan)

5. **Kunci Zoom Viewport & Target Sentuh di Bawah Standar Mobile (`32–36px`)** — *Fakta (`index.html` baris 5, 242, 357, 360)*
   - `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">` melarang *pinch-to-zoom* bagi pengguna dengan keterbatasan penglihatan atau saat memeriksa tabel padat.
   - Tombol aksi cepat pada Mode Jalan (`.wk-calc` dan `.wk-x`) berukuran `34px × 34px`, tombol `.modal-close` `32px × 32px`, dan `.btn-back` tinggi `36px` — di bawah minimum `44×44px` (Apple HIG) / `48×48dp` (Material 3) untuk penggunaan satu tangan sambil berjalan.
6. **Tidak Ada `:focus-visible` & Interaksi Keyboard/Scanner Eksternal Terbatas** — *Fakta (`index.html` baris 218, 464)*
   - Input menghapus `outline: none` dan tombol belum memiliki gaya `:focus-visible`. Jika operator memakai scanner Bluetooth (mode HID keyboard) atau admin menavigasi lewat keyboard desktop, posisi fokus tidak terlihat jelas.
7. **Hierarki Aksi Penutup & Export di Halaman Sampling Membingungkan** — *Fakta (`index.html` baris 1013–1023, 5027–5028)*
   - Tombol `#smp-export-pdf`, `#smp-export-xls`, `Mulai Sesi Baru`, dan `Ke Beranda` memakai `<button class="btn">` **tanpa modifier** `.btn-primary` / `.btn-secondary`, sehingga tampil seperti tombol abu-abu polos browser tanpa border/shadow dan tanpa status hover yang jelas.
   - Di layar Sampling aktif, `Selesai STO`, `Export PDF`, dan `Export Excel` bertumpuk sebagai 3 tombol selebar layar penuh di bagian paling bawah setelah daftar item yang bisa mencapai ratusan baris.
8. **Duplikasi & Kebingungan Jalur Navigasi** — *Fakta (`index.html` baris 564–640, 1029–1090)*
   - Pengguna memiliki 3 cara berbeda untuk membuka Pengaturan (Bottom Nav `Setting`, daftar Menu Utama di Home, dan ikon Lonceng "Menu Cepat" di pojok kanan atas Home yang ikonnya menyerupai notifikasi padahal isinya menu).
   - `Home` juga menampilkan blok `"Menu Utama"` dan `"Status Sistem"` padahal pengguna gudang saat membuka app hampir selalu ingin langsung melanjutkan sesi atau masuk ke Sampling STO.
9. **Orientasi PWA Terkunci Portrait (`manifest.json`)** — *Fakta (`manifest.json` baris 11)*
   - `"orientation": "portrait"` memaksa tablet atau perangkat desktop PWA tetap tegak, menghambat admin yang memakai tablet landscape saat mengecek banyak kolom data.

### C. MEDIUM (Mengurangi kenyamanan, kejelasan data, dan konsistensi)

10. **Dekorasi "Consumer Fintech / BCA" & Animasi Berlebihan di Alat Kerja Industri** — *Fakta (`index.html` baris 74–93, 400–481, 491–495)*
    - Latar memiliki 3 lingkaran gradien melayang konstan (`floatBg 14s infinite`), `.app-header::after` berdenyut (`pulseDot 6s infinite`), `.bnav-fab` berdenyut tanpa henti (`fabPulse 2.6s infinite`), ikon daftar warna-warni berulang tiap 4 baris (`nth-child(4n+1..4)`), dan transisi masuk halaman bertahap `.page.active > *` (`riseIn 0.5s` hingga delay `250ms`).
    - Pada perangkat Android kelas menengah di gudang, animasi kontinu dan `backdrop-filter: blur(10px)` menyedot baterai serta memberi jeda visual seperempat detik setiap berpindah tab.
11. **Terlalu Banyak Pill & Kartu Bersarang ("Cards Within Cards")** — *Fakta (`index.html` baris 3112–3351)*
    - Dalam satu grup item Mode Biasa (`renderGroupRow` + `renderItemDetailPanel`), terdapat kartu luar bertinta warna + garis tepi kiri tebal `border-left: 4px`, di dalamnya kartu anak lagi dengan border kiri `4px`, ditambah pill lokasi, pill status, chip editable Lokasi/Batch/Qty Sistem, lalu `recount-badge`.
    - Terlalu banyak penekanan warna serentak membuat mata cepat lelah dan menghilangkan kontras fokus terhadap baris yang benar-benar bermasalah (`criticalShort` / `major`).
12. **Ketidakkonsistenan Token CSS & Sisa Kode Lama (Technical/UI Debt)** — *Fakta (`index.html` baris 20–35 vs 386–460, 673–684, 899–1005)*
    - Terdapat dua blok `:root` di `<style>` yang saling menimpa, plus aturan `.menu-grid` / `.menu-tile` / `.promo-banner` yang sudah tidak terpakai di HTML.
    - Beberapa input halaman (`#history-search`, `#smp-search`, `#smp-filter-lokasi`, `#sampling-random-percent`, `#smp-input-*`, `#smp-calcnote-*`) menggunakan *inline style* dengan radius (`9px`–`10px`) yang berbeda dari `.settings-input` (`14px`) dan tanpa styling `:focus` yang seragam.
    - Blok `#cloud-sync-url` masih ada di DOM `#page-settings` dengan `style="display:none"`, serta teks versi awal di HTML (`v2.9` dan `2.2.0`) baru ditimpa JS saat load.
13. **Belum Ada Loading Skeleton & Empty/Error State yang Terstandar** — *Fakta (`index.html` baris 2083, 2100, 2143)*
    - Saat memuat Riwayat atau Rincian Sesi, tampilan hanya memperlihatkan teks polos `"Memuat sesi..."` atau kosong sejenak sebelum DOM muncul tiba-tiba (*layout shift*).
    - Beberapa error state memakai `.error-box`, lainnya `.settings-status.error`, lainnya teks centered abu-abu.

### D. LOW (Penyempurnaan visual & detail mikro)

14. **Angka Tidak Menggunakan `tabular-nums`** — *Fakta (`index.html` baris 33, 376, 3020)*
    - Angka metrik di kartu stat, kolom selisih, dan log Mode Jalan memakai font sans-serif proporsional tanpa `font-variant-numeric: tabular-nums`, sehingga angka `111` dan `888` tidak sejajar vertikal saat memindai daftar panjang.
15. **Label Teknis/Internal & Mikro-Teks Terlalu Panjang di Tombol/Toggle** — *Fakta (`index.html` baris 563, 797, 995)*
    - Header menampilkan badge versi (`v4.51`), "About" menampilkan badge `"Validasi struktur data: Aktif"` (status statis tidak interaktif), dan toggle Mode Jalan memuat deskripsi panjang 2 baris di dalam tombol itu sendiri.

---

## 5. Pemisahan Fakta vs Asumsi

| Kategori | Poin Penting |
| :--- | :--- |
| **Fakta Terverifikasi (Dari Source Code)** | Batas lebar `480px`; dua blok `:root` bertumpuk; rasio kontras `--tx3` (~2,3:1); `maximum-scale=1.0`; `.wk-toggle.on` terang di mode gelap; `.upload-zone` mengklaim drag & drop tanpa handler; tombol `.wk-calc`/`.wk-x` `34px`; tombol `.btn` tanpa varian di hasil/export; animasi infinite `fabPulse`/`floatBg`/`pulseDot`; tidak ada `:focus-visible`. |
| **Asumsi Operasional (Perlu Validasi Lapangan)** | Operator sering memakai satu tangan/sarung tangan; pencahayaan gudang kadang redup; mayoritas input oleh operator dilakukan di ponsel sedangkan admin lebih sering memakai laptop/tablet untuk upload Excel & review hasil; perpindahan antar-tab terhambat oleh animasi delay `250ms`. |
