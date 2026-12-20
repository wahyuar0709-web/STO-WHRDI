# ROADMAP_V2.md — Peta Jalan Fitur & Evolusi Arsitektur StokCek

| Atribut | Keterangan |
|---|---|
| **Produk** | **StokCek** (`v5.3.0` frontend · `Code.gs` `v5.1` backend) |
| **Tujuan** | Menentukan urutan pengembangan fitur bernilai tinggi dan indikator objektif kapan arsitektur perlu berevolusi ke **v2** (tanpa membuang investasi yang sudah berjalan) |
| **Tanggal Pembaruan** | 19 Desember 2026 |
| **Dokumen Terkait** | [`PRD.md`](PRD.md) · [`DATA_CONTRACT.md`](DATA_CONTRACT.md) · [`USER_FLOW_WIREFRAME.md`](USER_FLOW_WIREFRAME.md) · [`UAT_CHECKLIST.md`](UAT_CHECKLIST.md) |

---

## 1. Posisi Saat Ini (Baseline `v5.3.0`)

Fondasi produk dan dokumentasi inti **StokCek** sudah lengkap dan siap diuji lapangan penuh:
- **Produk berjalan:** PWA *offline-first* (`IndexedDB` + antrean sinkron), *Blind Count* ketat, *Mode Daftar* & *Mode Jalan* (`Batch` & `Lokasi` aktual diisi di lapangan), *Sesi Bersama* (2–8 HP), Mutasi Harian (`IN`/`OUT`/`MOVE`/`REJECT` + `VOID` khusus Admin), Dashboard 3 tingkat bebas duplikasi, panel petugas ringkas default, *smooth polling* + *scroll anchor*, peringatan `Unit` ambigu saat upload Excel, dan ekspor PDF/Excel.
- **Kualitas terverifikasi:** **67/67 pengujian otomatis lulus** (`tests/run.js`), lint & build bersih, pembatasan akses server-side (`ADMIN_ONLY_ACTIONS`) selaras dengan UI.
- **Dokumentasi hidup (*living docs*) lengkap:** `PRD.md`, `DATA_CONTRACT.md`, `USER_FLOW_WIREFRAME.md`, dan `UAT_CHECKLIST.md` sudah selaras dengan `README.md` dan `AGENT.md`.

---

## 2. Peta Jalan Fitur Bertahap

### Fase 1 — Penguatan Akurasi di v5.x *(Tanpa Ganti Stack)*
Prioritas rendah risiko yang bisa langsung ditambahkan di atas arsitektur Google Sheets + Apps Script saat ini:

| Fitur | Referensi Benchmark | Dampak Operasional | Perkiraan Effort |
|---|---|---|---|
| **Hitung Ulang Buta oleh Petugas Ke-2** | SAP WM/EWM | Item `needRecount` otomatis diarahkan ke operator berbeda/supervisor tanpa melihat angka hitungan pertama | Sedang |
| **Kode Alasan Selisih Wajib (*Reason Code*)** | SAP (`LI20`/`MI07`), NetSuite | Setiap selisih mayor wajib diberi alasan terstruktur (salah input, salah rak, rusak, belum mutasi) sebelum sesi difinalkan | Kecil–Sedang |
| **Cetak Label QR Code (Rak dulu / SKU)** | Sortly, Katana | Karena **label fisik di gudang belum memiliki QR code**, admin bisa mencetak stiker QR PDF langsung dari data master (bisa bertahap dari label rak dulu) | Kecil–Sedang |

### Fase 2 — Efisiensi & Tata Kelola Gudang *(Menengah)*
Fitur peningkatan kontrol saat volume transaksi & jumlah SKU semakin besar:

| Fitur | Referensi Benchmark | Dampak Operasional | Catatan Desain |
|---|---|---|---|
| **Klasifikasi ABC & Jadwal *Cycle Count*** | Odoo, NetSuite, Cin7 | Barang *fast-moving* / bernilai tinggi dihitung lebih sering tanpa menunggu STO total | Berbasis frekuensi mutasi atau kolom nilai opsional |
| **Nilai Finansial Selisih (`Qty × HPP`)** | Sortly, Katana, Cin7, SAP | Memprioritaskan investigasi dari selisih bernilai uang terbesar | **Admin-only**; tetap disembunyikan total pada *Blind Count* |
| **Persetujuan Bertingkat (*Approval Gate*)** | Odoo, NetSuite, SAP | Status sesi jelas: `Draft → Review Supervisor → Final` | Melengkapi jejak `_AuditLog` |
| ***Location / Bin Freeze* Ringan** | Cin7, SAP WM/EWM | Memblokir/memperingatkan mutasi pada rak yang sedang aktif dihitung | Melanjutkan mekanisme `cutOffAt` & blokir `VOID` aktif |
| **Mode Opsional Scan Urut: Rak → SKU** | NetSuite WMS, Odoo | Mengurangi salah rak pada area barang serupa | **Prasyarat:** dijalankan setelah label QR rak & SKU terpasang di gudang |
| **Lampiran Foto Barang / Bukti Selisih** | Sortly | Mempermudah verifikasi visual barang rusak/tanpa label | Perlu penyimpanan file terpisah (bukan string sel Sheets) |

### Fase 3 — Evolusi Arsitektur **StokCek v2** *(Hanya Bila Diperlukan)*
Saat ini kode v5.x (~39.114 baris total; beberapa file besar seperti `sampling.js`, `Code.gs`, dan `dashboard.js`) masih **layak dipakai**. Migrasi ke **v2** sebaiknya dilakukan **hanya ketika** pemicu di Bagian 3 terpenuhi.

- **Arah stack yang disarankan:**
  - **Frontend:** TypeScript modular (tetap PWA *offline-first* dengan `IndexedDB` + antrean sinkron + desain mobile-first).
  - **Backend & Database:** API ringan (Node.js / TypeScript) + database relasional (**PostgreSQL**) untuk query cepat, transaksi atomik sesungguhnya, dan sinkronisasi lebih mulus.
  - **Real-time sejati (opsional):** pembaruan cepat (*WebSocket / SSE*) untuk menggantikan *polling* 5–10 detik pada Sesi Bersama.
  - **Catatan tentang bahasa seperti Rust:** tidak perlu dipakai untuk membangun ulang seluruh aplikasi gudang seperti StokCek. Biaya pengembangan dan pemeliharaannya jauh lebih tinggi sementara hambatan utama aplikasi ini bukan kecepatan CPU, melainkan **latensi jaringan/Google Sheets dan alur kerja lapangan**. Rust baru masuk akal jika suatu hari muncul layanan komputasi berat khusus yang benar-benar menjadi *bottleneck*.
- **Strategi migrasi aman (*Strangler Pattern*):**
  1. Pertahankan `DATA_CONTRACT.md` sebagai acuan kompatibilitas format data.
  2. Bangun backend v2 + skrip impor 1-arah dari Google Sheets ke PostgreSQL.
  3. Uji paralel di **1 gudang percontohan** dengan `UAT_CHECKLIST.md` penuh sebelum *cut-over* ke seluruh gudang.
  4. Simpan ekspor Google Sheets sebagai laporan/backup cadangan selama masa transisi.

---

## 3. Indikator Kapan Tetap di v5.x vs Pindah ke v2

| Kondisi Operasional | Rekomendasi |
|---|---|
| 2–8 HP menghitung bersamaan, sinyal kadang putus, tanpa integrasi ERP otomatis | **Tetap di v5.x** — hemat biaya, sudah teruji, fokus pada Fase 1 |
| Pengguna aktif bersamaan mulai rutin **> 8–10 HP** | **Mulai rencanakan v2** (hindari antrean `LockService` 10 detik) |
| Sering muncul timeout / error `BUSY` atau kuota Google Apps Script tercapai | **Mulai rencanakan v2** |
| Manajemen butuh integrasi **2 arah langsung ke ERP / akuntansi** | **Pindah ke v2** (database relasional + API standar) |
| Tim pengembang > 2 orang & sering kesulitan mengubah file besar (`sampling.js`/`Code.gs`) | **Mulai modularisasi bertahap ke TypeScript** |
| Butuh lampiran foto masif & audit transaksi bernilai finansial tinggi | **Pindah ke v2** (object storage + PostgreSQL) |

---

## 4. Urutan Eksekusi Praktis Berikutnya

1. **Jalankan uji lapangan (`UAT_CHECKLIST.md`)** di 2 HP asli dengan gudang uji coba untuk mengumpulkan umpan balik nyata operator & admin.
2. **Perbaiki temuan UAT** (bila ada) sebelum rilis operasional penuh.
3. **Pilih 1–2 fitur Fase 1** yang paling terasa manfaatnya di gudang (misalnya *reason code* wajib atau *recount* buta oleh petugas kedua).
4. **Tinjau ulang tabel Bagian 3 setiap 6 bulan** untuk memutuskan apakah volume gudang sudah menuntut migrasi **v2**.

---

## 5. Status Rangkaian Dokumentasi *Living Docs*

- [x] [`PRD.md`](PRD.md) — Tujuan produk, benchmark 6 aplikasi serupa, RBAC, logika bisnis, UX lapangan, dan prioritas.
- [x] [`DATA_CONTRACT.md`](DATA_CONTRACT.md) — Kamus Excel (termasuk alasan bisnis 4 kolom wajib), skema Google Sheets, IndexedDB/`localStorage`, kompresi `__v: 2`, dan kontrak API `Code.gs`.
- [x] [`USER_FLOW_WIREFRAME.md`](USER_FLOW_WIREFRAME.md) — Peta navigasi, diagram alur Operator/Admin, wireframe ringan, dan checklist UX lapangan.
- [x] [`UAT_CHECKLIST.md`](UAT_CHECKLIST.md) — 32 skenario uji lapangan di HP asli & lembar persetujuan.
- [x] [`ROADMAP_V2.md`](ROADMAP_V2.md) — Peta jalan Fase 1–3 & indikator migrasi ke v2.
