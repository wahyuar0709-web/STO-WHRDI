# 02. Riset Referensi UI/UX & Benchmark Profesional

> **Catatan Kejujuran Riset:** Seluruh produk, sistem desain, dan platform referensi di bawah ini adalah produk dan panduan desain nyata beserta URL resminya. Tidak ada tangkapan layar (*screenshot*) yang diarang ataupun hasil uji pengguna palsu; apabila rincian visual tidak dapat dilihat langsung di lingkungan teks ini, analisis difokuskan pada pola antarmuka dan pedoman resmi yang terverifikasi.

---

## 1. Ringkasan Fokus Riset
Untuk merancang ulang **RDI-STO** secara tepat guna, riset dibagi menjadi 3 kelompok referensi yang saling melengkapi:
1. **Produk Nyata Manajemen Gudang & Stock Count** (pola alur hitung stok, scan, selisih, approval).
2. **Design System Industri & Mobile Standar Emas** (ergonomi sentuh, keterbacaan, tabel data, responsivitas mobile-ke-desktop).
3. **Eksplorasi Pola UI/UX dari Platform Desain** (pola *offline banner*, konfirmasi berisiko, dan alur mobile operasional).

---

## 2. Daftar Referensi UI/UX (10 Benchmark Terpilih)

### Referensi 1: Odoo Inventory & Barcode App
1. **Nama Aplikasi:** Odoo Inventory (Odoo Barcode Mobile Interface)
2. **Link Sumber Asli:** https://www.odoo.com/documentation (bagian *Inventory & Barcode*)
3. **Halaman / Alur yang Relevan:** Alur *Inventory Adjustments / Physical Count* di perangkat genggam & tablet gudang.
4. **Elemen Desain Menarik:**
   - Tampilan *"Head-Down"*: layar fokus pada 1 tugas aktif (lokasi → produk → kuantitas) dengan teks prompt jelas (*"Scan a location"*, *"Apply"*).
   - Kontras tinggi dengan umpan balik seketika saat jumlah melebihi/kurang atau lokasi berubah.
5. **Kelebihan UX:** Meminimalkan jumlah ketukan per item; ramah baik untuk kamera ponsel maupun pemindai Bluetooth; kontrol tetap aman untuk jari di gudang sibuk.
6. **Kekurangan / Keterbatasan:** Terlalu padat dan kaku untuk pengguna kasual tanpa pelatihan; sangat bergantung pada konsep ERP Odoo (`stock.quant`).
7. **Kesesuaian dengan RDI-STO:** **Sangat Tinggi** — khususnya sebagai tolok ukur penyempurnaan **Mode Jalan** dan **Sesi Bersama** di RDI-STO agar tidak terlalu banyak form terbuka sekaligus.

---

### Referensi 2: Shopify POS Pro — Native Stock Counts
1. **Nama Aplikasi:** Shopify Stock Counts (Shopify POS & Admin)
2. **Link Sumber Asli:** https://help.shopify.com (dokumentasi *Stock Counts / Inventory Management*)
3. **Halaman / Alur yang Relevan:** Siklus 4 tahap hitung stok (*Draft/Setup → Active Count → Variance Review → Manager Approval*).
4. **Elemen Desain Menarik:**
   - Memisahkan dengan tegas layar **menghitung (Count)** dari layar **meninjau selisih (Variance Review)** dan **penguncian akhir**.
   - Memperbarui total hitungan di UI secara *optimistic* (tanpa memblokir input dengan loading spinner).
5. **Kelebihan UX:** Mencegah kesalahan fatal (seperti mengunci nol stok item yang terlewat tanpa peringatan jelas); tampilan selisih (*Expected vs Counted vs Delta*) sangat mudah dipindai mata.
6. **Kekurangan / Keterbatasan:** Terikat ekosistem retail/e-commerce berbayar (POS Pro) dan kurang mengakomodasi pelacakan multi-batch manufaktur.
7. **Kesesuaian dengan RDI-STO:** **Sangat Tinggi** — menjadi acuan utama untuk merapikan alur *Pra-Sesi → Hitung Aktif → Review Selisih → Selesai/Export* di RDI-STO.

---

### Referensi 3: SAP Fiori Design Guidelines (Inventory & Responsive Tables)
1. **Nama Aplikasi / Sistem:** SAP Fiori Design System (Web & Mobile)
2. **Link Sumber Asli:** https://experience.sap.com/fiori-design-web/
3. **Halaman / Alur yang Relevan:** *Object Page*, *List Report*, *Responsive Table*, dan pedoman *Semantic Colors & Content Density*.
4. **Elemen Desain Menarik:**
   - Pemisahan aturan *Responsive Table* (yang otomatis berubah menjadi baris tumpuk rapi di layar sempit tanpa horizontal overflow) vs *Grid Table* untuk ribuan baris di desktop.
   - Penggunaan warna semantik yang disiplin (merah = kritis/hilang, kuning/amber = perlu perhatian, hijau = cocok, netral = belum diproses) selalu dipasangkan dengan teks/ikon eksplisit.
5. **Kelebihan UX:** Konsisten lintas ponsel dan desktop; sangat ramah untuk pekerja logistik yang butuh keputusan cepat berbasis status tanpa dekorasi berlebihan.
6. **Kekurangan / Keterbatasan:** Terlihat kaku/birokratis bila diterapkan mentah-mentah ke aplikasi UKM/gudang modern yang ringkas.
7. **Kesesuaian dengan RDI-STO:** **Sangat Tinggi** — menjadi referensi utama penataan warna semantik selisih stok, tata letak kartu-ke-tabel responsif, dan kejelasan audit.

---

### Referensi 4: inFlow Inventory Mobile
1. **Nama Aplikasi:** inFlow Inventory (Web, Windows, iOS/Android)
2. **Link Sumber Asli:** https://www.inflowinventory.com
3. **Halaman / Alur yang Relevan:** Fitur *Stock Counts / Split Count Sheets* antar anggota tim.
4. **Elemen Desain Menarik:**
   - Pembagian lembar hitung besar ke beberapa anggota tim dengan ringkasan progres yang jelas.
   - Kartu item ringkas dengan angka *On Hand* vs *Counted* berdampingan dan kontrol stepper/input besar.
5. **Kelebihan UX:** Menghubungkan pengalaman admin di desktop (menyiapkan sesi & merekonsiliasi) dengan operator lapangan di ponsel secara mulus.
6. **Kekurangan / Keterbatasan:** Membutuhkan aplikasi native terpisah; beberapa fitur tim hanya ada di paket tingkat lanjut.
7. **Kesesuaian dengan RDI-STO:** **Tinggi** — langsung relevan dengan fitur **Sesi Bersama** serta pemisahan peran Operator vs Admin di RDI-STO.

---

### Referensi 5: Sortly Inventory Mobile
1. **Nama Aplikasi:** Sortly
2. **Link Sumber Asli:** https://www.sortly.com
3. **Halaman / Alur yang Relevan:** Tampilan daftar gudang/folder lokasi, kartu stok minimalis, dan navigasi bawah yang bersih.
4. **Elemen Desain Menarik:**
   - Hierarki lokasi berbentuk folder/daftar yang sangat intuitif bagi pengguna non-teknis tanpa istilah ERP rumit.
   - Jarak antar elemen (*whitespace*) lega, kartu bersih tanpa border kiri tebal atau pill bertumpuk.
5. **Kelebihan UX:** Kurva belajar nyaris nol — pengguna baru langsung paham cara memilih lokasi dan mengubah jumlah barang dalam hitungan detik.
6. **Kekurangan / Keterbatasan:** Kurang cocok untuk ribuan baris tabel audit manufaktur, perhitungan toleransi variance%, maupun multi-batch kompleks.
7. **Kesesuaian dengan RDI-STO:** **Tinggi (untuk kesederhanaan visual)** — mengajarkan cara menyederhanakan kartu item agar tidak sesak oleh terlalu banyak kotak dan badge.

---

### Referensi 6: Cin7 Core WMS & Zoho Inventory Mobile
1. **Nama Aplikasi:** Cin7 Core WMS / Zoho Inventory Mobile
2. **Link Sumber Asli:** https://www.cin7.com dan https://www.zoho.com/inventory/
3. **Halaman / Alur yang Relevan:** Modul *Stocktake / Physical Stock Adjustment* mobile dengan toleransi koneksi terputus (*offline-capable*).
4. **Elemen Desain Menarik:**
   - Penanda status sinkronisasi yang tenang namun jelas (*persisted locally / synced*), serta pemisahan jelas antara item *pending* dan item *completed*.
   - Fokus kolom otomatis saat memilih item agar operator langsung mengetik angka.
5. **Kelebihan UX:** Aman untuk gudang dengan sinyal lemah; mengurangi risiko lupa menekan tombol simpan.
6. **Kekurangan / Keterbatasan:** Tampilan antarmuka Zoho/Cin7 cenderung padat teks dan memiliki banyak menu samping bagi operator yang hanya butuh tugas hitung stok.
7. **Kesesuaian dengan RDI-STO:** **Tinggi** — menguatkan pendekatan *offline-first* RDI-STO (IndexedDB + banner status koneksi non-intrusif).

---

### Referensi 7: IBM Carbon Design System
1. **Nama Sistem Desain:** Carbon Design System (IBM)
2. **Link Sumber Asli:** https://carbondesignsystem.com
3. **Halaman / Alur yang Relevan:** Pola *Data Table (Expandable Rows & Batch Actions)*, *UI Shell (Left Rail + Top Bar)*, dan *Tabular Typography*.
4. **Elemen Desain Menarik:**
   - Penggunaan *tabular numerals* untuk semua kolom angka agar perbandingan stok sistem vs fisik sejajar vertikal.
   - Pola *Expandable Row*: ringkas saat tertutup (Kode, Nama, Lokasi, Status), terbuka penuh hanya ketika pengguna butuh detail batch/supplier/catatan hitung.
   - Navigasi desktop menggunakan *Left Sidebar/Rail* tetap, yang otomatis menciut rapi di perangkat mobile.
5. **Kelebihan UX:** Aksesibilitas WCAG AA ketat, kontras sangat terbaca, dan sangat efisien untuk layar desktop maupun tablet admin.
6. **Kekurangan / Keterbatasan:** Terlalu datar/teknis untuk ponsel jika tidak dipadukan dengan ukuran sentuh dan sheet mobile yang nyaman.
7. **Kesesuaian dengan RDI-STO:** **Sangat Tinggi (untuk Desktop & Kartu Expandable)** — pola *expandable row* sangat cocok dengan grup multi-lokasi/batch di RDI-STO!

---

### Referensi 8: Google Material Design 3 (M3)
1. **Nama Sistem Desain:** Material Design 3 (Google)
2. **Link Sumber Asli:** https://m3.material.io
3. **Halaman / Alur yang Relevan:** *Navigation Bar* (mobile), *Navigation Rail / Drawer* (tablet/desktop), *Bottom Sheets*, *Tonal Elevation*, dan standar target sentuh `48×48dp`.
4. **Elemen Desain Menarik:**
   - Adaptasi navigasi berbasis ukuran layar (*Compact < 600px* pakai Bottom Navigation Bar 3–5 tab bersih; *Medium/Expanded ≥ 600px/840px* beralih ke Navigation Rail/Sidebar).
   - Penggunaan *Tonal Surfaces* (perbedaan tingkat warna permukaan halus daripada banyak bayangan berat) yang juga bekerja mulus di Mode Malam (*Dark Mode*).
5. **Kelebihan UX:** Standar ergonomi sentuh Android paling teruji; solusi sangat bersih untuk masalah RDI-STO yang saat ini terkunci `480px`.
6. **Kekurangan / Keterbatasan:** Komponen default M3 kadang memakai *border-radius* pil berlebihan jika tidak dikendalikan untuk data padat.
7. **Kesesuaian dengan RDI-STO:** **Sangat Tinggi** — memecahkan masalah navigasi responsif Mobile ↔ Desktop dan konsistensi Dark Mode.

---

### Referensi 9: Apple Human Interface Guidelines (HIG)
1. **Nama Sistem Desain:** Human Interface Guidelines (Apple)
2. **Link Sumber Asli:** https://developer.apple.com/design/human-interface-guidelines/
3. **Halaman / Alur yang Relevan:** *Layout*, *Modality (Sheets)*, *Touch Targets (44×44pt)*, *Clarity & Deference*, *Dark Mode Contrast*.
4. **Elemen Desain Menarik:**
   - Prinsip *Deference*: antarmuka mundur ke belakang agar konten/data kerja (kode barang, lokasi, angka stok) menjadi bintang utama—bukan hiasan header atau gelembung latar.
   - Aturan ketat ukuran target sentuh minimum `44×44pt` dan pembukaan kontrol aksi utama di area ibu jari (*thumb zone*).
5. **Kelebihan UX:** Sangat nyaman digunakan berjam-jam tanpa kelelahan mata atau salah ketuk.
6. **Kekurangan / Keterbatasan:** Fokus pada iOS native; pola desktop tabel padat perlu dilengkapi dari Carbon/Fiori.
7. **Kesesuaian dengan RDI-STO:** **Tinggi** — langsung memperbaiki keterbacaan iOS/Android PWA dan mengganti estetika dekoratif yang berlebihan.

---

### Referensi 10: Pola Desain Industri dari Dribbble, Behance, Mobbin, Page Flows & Figma Community
1. **Nama Sumber / Koleksi Pola:**
   - **Dribbble** ("Warehouse Stock Opname Mobile App", "Mobile Cycle Count UX"): https://dribbble.com/shots
   - **Behance** (Case study aplikasi gudang & stok opname mobile): https://www.behance.net
   - **Mobbin** (Pola *Operations / Retail Inventory / Offline Sync Banners*): https://mobbin.com
   - **Page Flows** (Alur *Managing Inventory* & *Fulfillment Flows*): https://pageflows.com
   - **Figma Community** (*Inventory / WMS UI Kits* dengan Auto Layout & state varian): https://www.figma.com/community
2. **Elemen Desain Menarik:**
   - *Progress Bar* jelas di bagian atas sesi aktif (mis. persentase terhitung), bukan sekadar 3 kotak angka terpisah.
   - *Sticky Action Bar* yang ringkas di bawah atau di atas (hanya 1 CTA utama + menu sekunder ringkas), bukan tumpukan 3–4 tombol besar di dasar halaman.
   - *Skeleton loading* dan *Empty state* bergambar/ikon fungsional yang mengajak aksi pertama (mis. "Tambah Gudang" atau "Upload Master").
3. **Kelebihan UX:** Memperlihatkan konvensi modern yang akrab di mata pengguna saat ini (transisi *bottom sheet*, dialog konfirmasi berisiko dengan kontras tegas, ringkasan progres visual).
4. **Kekurangan / Keterbatasan:** Banyak konsep di Dribbble/Behance mengorbankan kontras aksesibilitas atau terlalu optimistis terhadap panjang nama barang nyata (nama material manufaktur sering panjang 40–80 karakter).
5. **Kesesuaian dengan RDI-STO:** **Sedang–Tinggi** — sangat baik diadopsi untuk *progress bar*, *loading skeleton*, *empty state*, dan tata letak ringkas asal tetap disaring oleh prinsip keterbacaan & teks panjang manufaktur.

---

## 3. Sintesis Pola Terbaik yang Layak Diadopsi vs Dihindari

### Elemen yang Harus Diadopsi
- **Clean Adaptive Shell (M3 + Carbon):** Bottom Nav bersih (tanpa FAB berdenyut) di ponsel `< 768px`, dan **Left Sidebar / Rail** proporsional + area konten lebar (`max-width: 1120px` atau split panel) di tablet/desktop `≥ 768px`.
- **Head-Down Operational Clarity (Odoo + HIG):** Hilangkan gelembung melayang, kartu ala *mobile banking* yang menyita layar Home, dan animasi masuk bertahap `250ms`. Biarkan data stok dan aksi STO menjadi pusat perhatian.
- **Segmented Workflow (Shopify Stock Counts + inFlow):** Alur visual yang tegas antara *Setup/Resume → Hitung Aktif (Biasa / Mode Jalan / Sesi Bersama) → Review Selisih & Hitung Ulang → Finalisasi & Export*.
- **Tabular & Semantic Discipline (SAP Fiori + Carbon):** Angka pakai `tabular-nums`, kontras teks minimum WCAG AA `4.5:1`, satu level kartu (*no cards within cards*), dan badge status tanpa berlebihan.

### Elemen yang Harus Dihindari
- ❌ Dekorasi *fintech/consumer app* (lingkaran latar bergerak, ikon pelangi acak tiap 4 baris, badge pil bertumpuk-tumpuk).
- ❌ Mengurung tampilan desktop di kotak `480px`.
- ❌ Mengikuti konsep Dribbble dengan font abu-abu pudar `10px` atau input transparan tanpa border jelas (gagal di gudang terang/redup).
- ❌ Meniru tabel ERP super-kompleks dengan 12 kolom sekaligus di layar HP.
