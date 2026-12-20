# UAT_CHECKLIST.md — Checklist Uji Lapangan (User Acceptance Test) StokCek

| Atribut | Keterangan |
|---|---|
| **Produk** | **StokCek** (`v5.3.0` frontend · `Code.gs` `v5.1` backend) |
| **Tujuan** | Panduan pengujian praktis di **HP asli** di lantai gudang sebelum rilis operasional atau setelah pembaruan besar |
| **Tanggal Pembaruan** | 19 Desember 2026 |
| **Acuan Terkait** | [`PRD.md`](PRD.md) · [`DATA_CONTRACT.md`](DATA_CONTRACT.md) · [`USER_FLOW_WIREFRAME.md`](USER_FLOW_WIREFRAME.md) |

---

## 1. Persiapan Sebelum Uji Lapangan

Pastikan perlengkapan berikut siap sebelum memulai pengujian:
- **Perangkat:** minimal **2 HP** (disarankan 1 Android Chrome + 1 perangkat kedua untuk simulasi **Sesi Bersama**), sudah dipasang ke layar utama (*Add to Home Screen*) bila menguji PWA.
- **Akun uji:** 1 akun **Admin** dan 2 akun **Operator** (misal `op_a`, `op_b`).
- **Gudang uji coba:** gunakan sheet/spreadsheet uji terpisah (jangan langsung mencampur data produksi).
- **File Excel uji (`master_uat.xlsx`):**
  - 10–20 baris berisi **4 kolom wajib saja** (`Material Code`, `Material Name`, `Stok Inventory`, `Unit`) untuk memastikan `Batch`/`Lokasi`/`Tanggal Kedatangan` benar-benar opsional.
  - Sisipkan 2 baris contoh satuan ambigu: `Unit = "450"` dan `Unit = "10000m"`.
  - Sisipkan 1 item stok `0` dan 1 item dengan `Spesifikasi` jelas.

---

## 2. Daftar Skenario Uji Lapangan

Tandai **`[x]`** pada kolom Hasil bila sudah lulus uji. Catat temuan/screenshot bila gagal.

### A. Login, Hak Akses & PWA
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-01` | Operator | Salah masukkan password 5 kali berturut-turut | Akun terkunci sementara 5 menit & tampil pesan jelas | [ ] | |
| `UAT-02` | Operator | Masuk sebagai Operator & cek menu bawah | Hanya 4 tab (`Beranda`, `STO`, `Riwayat`, `Dasbor`); menu **Mutasi**, **Upload**, dan **Kelola User** tidak tampil | [ ] | |
| `UAT-03` | Semua | Pasang aplikasi ke layar utama, tutup, nyalakan **Mode Pesawat**, lalu buka lagi | Aplikasi tetap terbuka normal (termasuk aset lokal) | [ ] | |
| `UAT-04` | Operator | Simulasikan token habis saat masih ada hitungan lokal belum terkirim | Muncul layar login ulang; **hitungan lokal di HP tidak hilang** | [ ] | |

### B. Upload Master Excel (Khusus Admin)
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-05` | Admin | Unggah Excel yang **hanya memiliki 4 kolom wajib** (tanpa `Batch`, `Lokasi`, `Tanggal Kedatangan`) | Tidak ditolak; muncul pratinjau + tombol inline **`Lanjutkan Upload`** | [ ] | |
| `UAT-06` | Admin | Unggah file yang berisi baris `Unit = "450"` dan `Unit = "10000m"` | Nilai tersebut disorot di pratinjau & muncul kartu peringatan *non-pemblokir*; tombol **`Lanjutkan Upload`** tetap aktif | [ ] | |
| `UAT-07` | Admin | Unggah Excel > 350 baris dengan mode `Tambah / Perbarui Data` | Progres upload berjalan bertahap per 350 baris hingga selesai tanpa layar membeku | [ ] | |

### C. Sampling STO Solo & Mode Jalan
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-08` | Operator | Pilih gudang → mode `Semua Item` → `Mulai STO` | Alur 3 langkah jelas & langsung masuk daftar hitung | [ ] | |
| `UAT-09` | Operator | Di **Mode Jalan**, pilih item dari master tanpa `Batch`, lalu isi **Batch aktual**, **Rak**, dan **Jumlah** | Tersimpan sebagai temuan aktual dengan batch/rak lapangan; mengisi rak yang sama 2 kali **menjumlahkan** angka | [ ] | |
| `UAT-10` | Operator | Gunakan ikon **Kalkulator** (`12*5+3`) dan input multi-lokasi | Hasil dihitung tepat dan tersimpan rapi | [ ] | |
| `UAT-11` | Operator | Uji tombol **Scan Barcode/QR** (termasuk kondisi label buram/izin kamera ditolak) | Scan mengisi kolom cari dengan cepat; bila gagal, input ketik manual tetap lancar | [ ] | |

### D. Sesi Bersama (`SH`) Multi-HP
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-12` | Admin + 2 Op | Mulai Sesi Bersama di gudang uji, lalu `op_a` & `op_b` bergabung | `op_a` & `op_b` diminta konfirmasi sebelum gabung; indikator status kirim & jumlah HP aktif terlihat | [ ] | |
| `UAT-13` | 2 Operator | `op_a` input 60 dan `op_b` input 30 pada barang & rak yang sama | Dalam ~5–10 detik kedua HP menampilkan total **90** dan merinci kontribusi masing-masing tanpa saling menimpa | [ ] | |
| `UAT-14` | Operator | `op_a` mencoba menekan **Selesai** atau mengubah hitungan milik `op_b` | Operator tidak dapat mengedit hitungan orang lain & tidak dapat menyelesaikan Sesi Bersama (khusus **Admin**) | [ ] | |
| `UAT-15` | Admin | Tekan **Selesai** setelah semua HP berstatus `✓ tersinkron` | Hasil akhir tersimpan; HP `op_a` & `op_b` otomatis berpindah ke layar hasil | [ ] | |

### E. Blind Count & Validasi Tag STO
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-16` | Admin + Op | Aktifkan **Blind Count** di Pengaturan, lalu buka STO sebagai Operator | Stok sistem dan angka selisih **tidak tampil sama sekali** di layar Operator (hanya status netral seperti *"Tercatat"*) | [ ] | |
| `UAT-17` | Admin + Op | Aktifkan **Wajib Tag STO** (`enforceRequireTag`), coba selesaikan item tanpa nomor tag | Aplikasi menolak penyelesaian & menyorot item yang belum memiliki tag | [ ] | |
| `UAT-18` | Operator | Masukkan **No Tag STO** yang sama pada dua item dalam sesi yang sama | Sistem mendeteksi dan memperingatkan/menolak konflik tag ganda | [ ] | |

### F. Sinyal Putus (*Offline-First*)
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-19` | Operator | Aktifkan **Mode Pesawat** di tengah penghitungan, isi 5 item, lalu tutup paksa browser | Banner offline tampil jelas; saat browser dibuka kembali, seluruh 5 item tetap utuh | [ ] | |
| `UAT-20` | Operator | Matikan **Mode Pesawat** (sinyal kembali) | Data otomatis tersinkron ke server dan status berubah menjadi `✓ tersinkron` | [ ] | |
| `UAT-21` | Admin + Op | Di Sesi Bersama, 1 HP offline sambil menghitung lalu kembali online | Saat sinyal pulih, angka dari HP offline masuk ke total bersama tanpa menghapus hitungan HP lain | [ ] | |

### G. Mutasi Harian & Void (Khusus Admin)
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-22` | Admin | Catat `OUT` / `MOVE` saat offline, lalu online kembali | Tersimpan di antrean HP & otomatis tersinkron ke server saat sinyal kembali | [ ] | |
| `UAT-23` | Admin | Coba input `OUT` yang membuat stok rak menjadi minus **tanpa mengisi alasan** | Ditolak sampai alasan wajib dipilih; setelah diisi, berhasil disimpan | [ ] | |
| `UAT-24` | Admin | Coba **VOID** mutasi yang waktunya tercakup dalam sesi STO aktif | Diblokir dengan peringatan konflik STO aktif | [ ] | |

### H. Dasbor Stok & Keterbacaan Lapangan
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-25` | Admin | Buka panel **Aktivitas Petugas Real-Time** | Default tampil **ringkas**; detail lengkap baru terbuka saat baris petugas diklik atau tombol `Detail` ditekan | [ ] | |
| `UAT-26` | Admin | Lihat kartu item dengan `Unit = "450"` dan `Unit = "10000m"` | Qty dan satuan **tidak menempel** (tidak tampil `10.000 450`); satuan tampil terpisah dengan label `Satuan:` | [ ] | |
| `UAT-27` | Admin | Buka item dengan **multi-hitungan pada satu rak** (contoh 4 tag di rak `C8`) | Level 2 hanya ringkasan padat (tanpa daftar tag panjang/duplikat); Level 3 menampilkan **1 daftar kronologis `#1..#4`** | [ ] | |
| `UAT-28` | Admin | Scroll daftar item sampai item ke-3 atau ke bawah, diamkan ≥ 30 detik saat live polling berjalan | Layar **tidak berkedip/loncat kembali ke item ke-1**; posisi scroll tetap terjaga | [ ] | |
| `UAT-29` | Semua | Uji di tema **Terang** dan **Gelap** di bawah cahaya terang gudang | Teks terbaca jelas (`≥ 12px`) dan tombol nyaman ditekan jempol (`≥ 44px`) | [ ] | |

### I. Hasil Akhir, Audit & Ekspor Laporan
| ID | Peran | Langkah Uji | Hasil yang Diharapkan | Lulus | Catatan |
|---|---|---|---|:---:|---|
| `UAT-30` | Admin | Periksa tab `_Ringkasan_STO` dan `_Hasil_STO` di Google Sheets setelah sesi selesai | Angka total item, selisih, dan IRA **100% sinkron** antara ringkasan dan rincian | [ ] | |
| `UAT-31` | Semua | Unduh laporan **PDF** dan **Excel** (termasuk saat koneksi dimatikan setelah aset ter-cache) | File terbuka rapi tanpa karakter rusak dan tanpa bocoran angka sistem jika sesi berstatus Blind Count | [ ] | |
| `UAT-32` | Admin | Buka sesi yang belum memiliki 1 pun barang dihitung | Nilai IRA tampil **`–`** (bukan `0%` atau `NaN`) | [ ] | |

---

## 3. Ringkasan & Persetujuan Hasil UAT

| Item | Keterangan |
|---|---|
| **Tanggal Uji** | `____ / ____ / 2026` |
| **Versi Aplikasi / `Code.gs`** | `StokCek v5.3.0 / Code.gs v5.1` |
| **Perangkat & Browser** | *(contoh: Samsung A34 Chrome 131, iPhone 13 Safari)* |
| **Total Skenario Lulus** | `____ / 32` |
| **Temuan Kritis (Blocker)** | *(tulis ID uji bila ada yang gagal)* |
| **Diperiksa Oleh (Admin/Supervisor)** | `___________________________` |
| **Perwakilan Operator Lapangan** | `___________________________` |
| **Keputusan Rilis** | `[ ] Layak Operasional` · `[ ] Perlu Perbaikan Dulu` |
