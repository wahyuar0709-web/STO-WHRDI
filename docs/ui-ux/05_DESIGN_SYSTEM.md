# 05. Spesifikasi Design System (RDI-STO Design Tokens & Components)

> **Prinsip Implementasi:** Design System ini dirancang agar langsung dapat diterapkan menggunakan **CSS Custom Properties (`:root` + `body.dark`)** di dalam `index.html` tanpa memerlukan bundler tambahan (Tailwind/Webpack), kompatibel penuh dengan offline Service Worker dan Content Security Policy (`'self'`).

---

## 1. Color Palette (WCAG AA Verified ≥ 4.5:1)

Seluruh pasangan teks dan latar belakang di bawah ini dihitung agar memenuhi **minimal kontras 4.5:1** untuk teks normal dan **≥ 3:1** untuk elemen UI/batas komponen (menggantikan `--tx3` lama yang hanya ~2.3:1 serta menghapus warna hardcoded light-only di dark mode).

### A. Light Mode (`:root`)
| Token | Nilai Hex | Fungsi | Target Pasangan & Kontras |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F3F6FA` | Latar aplikasi utama | — |
| `--bg-surface` | `#FFFFFF` | Kartu utama, modal, input | — |
| `--bg-subtle` | `#F8FAFC` | Header tabel, sub-panel, chip netral | — |
| `--bg-hover` | `#EEF3F9` | Latar hover baris/list | — |
| `--tx-primary` | `#0F172A` | Judul, angka utama, nama barang | Di `#FFFFFF` = **17.9:1** |
| `--tx-secondary` | `#334155` | Subjudul, isi deskripsi, nilai metadata | Di `#FFFFFF` = **10.3:1** |
| `--tx-muted` | `#526075` | Label field, cap waktu, hint input | Di `#FFFFFF` = **6.3:1**, di `#F3F6FA` = **5.8:1** |
| `--bdr-default` | `#D5DFEC` | Garis tepi kartu, divider | Kontras batas jelas tanpa silau |
| `--bdr-strong` | `#94A3B8` | Garis tepi input & kontrol interaktif | ≥ 2.6:1 + focus ring jelas |
| `--accent` | `#0A5DB0` | Tombol primer, tab aktif, focus ring | Teks `#FFFFFF` di atas `#0A5DB0` = **6.5:1** |
| `--accent-hover` | `#084B8E` | Hover tombol primer | — |
| `--accent-tint` | `#E8F1FC` | Latar pill aktif / toggle ON | Teks `#074584` = **8.1:1** |
| `--status-ok` | `#047857` | Status *Match* / Tersinkron | Teks di `#ECFDF5` = **5.3:1** |
| `--status-ok-bg` | `#ECFDF5` | Latar badge *Match* | — |
| `--status-warn` | `#B45309` | Status *Minor* / Draft / Peringatan | Teks di `#FFFBEB` = **4.9:1** |
| `--status-warn-bg` | `#FFFBEB` | Latar badge *Minor* | — |
| `--status-err` | `#B91C1C` | Status *Major* / *Critical* / Error | Teks di `#FEF2F2` = **5.9:1** |
| `--status-err-bg` | `#FEF2F2` | Latar badge *Major* / Error | — |
| `--status-new` | `#6D28D9` | Status *Unrecorded* / Item baru | Teks di `#F5F3FF` = **6.6:1** |
| `--status-new-bg` | `#F5F3FF` | Latar badge *Unrecorded* | — |

### B. Dark Mode (`body.dark`) — *Tonal Layering*
| Token | Nilai Hex / RGBA | Fungsi | Target Pasangan & Kontras |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#0E131D` | Kanvas gelap utama | — |
| `--bg-surface` | `#161E2E` | Kartu level 1, input, rail | — |
| `--bg-subtle` | `#1E293B` | Kartu level 2, header tabel, chip | — |
| `--bg-hover` | `#26344A` | Latar hover list/tombol ghost | — |
| `--tx-primary` | `#F1F5F9` | Judul, angka utama | Di `#161E2E` = **15.1:1** |
| `--tx-secondary` | `#CBD5E1` | Deskripsi, label sekunder | Di `#161E2E` = **10.7:1** |
| `--tx-muted` | `#94A3B8` | Hint, cap waktu, label kecil | Di `#161E2E` = **5.7:1** |
| `--bdr-default` | `#2A364B` | Garis tepi kartu, divider | Jelas tanpa menyilaukan |
| `--bdr-strong` | `#475569` | Garis tepi input di mode gelap | — |
| `--accent` | `#3B9BF0` | Tombol primer & indikator aktif | Teks `#081423` di atas `#3B9BF0` = **6.8:1** *(atau `#FFFFFF` di atas `#146EC4`)* |
| `--accent-hover` | `#5CADF5` | Hover aksi | — |
| `--accent-tint` | `rgba(59, 155, 240, 0.16)` | Latar toggle ON (`.wk-toggle.on` & chip aktif) | Memperbaiki bug split-brain putih di dark mode |
| `--status-ok` / `bg` | `#34D399` / `rgba(16, 185, 129, 0.15)` | *Match* | Teks `#34D399` di `#161E2E` = **8.9:1** |
| `--status-warn` / `bg` | `#FBBF24` / `rgba(245, 158, 11, 0.15)` | *Minor* / Draft | Teks `#FBBF24` di `#161E2E` = **10.4:1** |
| `--status-err` / `bg` | `#FCA5A5` / `rgba(239, 68, 68, 0.16)` | *Major* / Error | Teks `#FCA5A5` di `#161E2E` = **8.4:1** |
| `--status-new` / `bg` | `#C4B5FD` / `rgba(139, 92, 246, 0.16)` | *Unrecorded* | Teks `#C4B5FD` di `#161E2E` = **8.8:1** |

---

## 2. Typography Scale

**Aturan Wajib:** Tidak ada teks di bawah **`12px` (`0.75rem`)**. Semua angka stok, persentase, dan tabel memakai `font-variant-numeric: tabular-nums`.

| Peran Token | Ukuran | Line-Height | Weight | Penggunaan |
| :--- | :--- | :--- | :--- | :--- |
| `--type-display` | `24px` (`1.5rem`) | `1.2` | `700` | Angka KPI utama / IRA% hasil akhir (`tabular-nums`) |
| `--type-h1` | `20px` (`1.25rem`) | `1.25` | `700` | Judul halaman / nama gudang aktif |
| `--type-h2` | `16px` (`1rem`) | `1.35` | `700` | Judul bagian (*section header*) & judul modal |
| `--type-body` | `14px` (`0.875rem`) | `1.45` | `400 / 600` | Nama barang, teks instruksi, isi kartu, input teks (mencegah auto-zoom iOS saat `16px` di input mobile!) |
| `--type-input-mobile` | `16px` (`1rem`) | `1.4` | `500` | Semua `<input>`/`<select>` pada viewport `< 768px` agar Safari iOS tidak melakukan auto-zoom |
| `--type-meta` | `12px` (`0.75rem`) | `1.35` | `500 / 600` | Label field, cap waktu, badge status, label tab navigasi |
| `--type-code` | `13px` (`0.8125rem`) | `1.35` | `600` | Kode SKU, nomor Batch, lokasi rak (`--fm` + `tabular-nums`) |

---

## 3. Spacing Scale

Berbasis grid **4px**:
- `--sp-1`: `4px` (jarak ikon ke teks dalam badge, jarak antar garis label-nilai)
- `--sp-2`: `8px` (gap chip, padding vertikal dalam badge/bar padat)
- `--sp-3`: `12px` (jarak vertikal antar kartu daftar item & antar input form)
- `--sp-4`: `16px` (padding internal kartu standar di mobile, margin sisi layar mobile)
- `--sp-5`: `20px` (padding modal, jarak antar section utama)
- `--sp-6`: `24px` (padding halaman desktop, jarak kolom grid desktop)
- `--sp-8`: `32px` (pemisah blok besar pada layout desktop)

---

## 4. Border Radius

| Token | Nilai | Penggunaan |
| :--- | :--- | :--- |
| `--r-xs` | `6px` | Badge status, tag lokasi/batch, sel fokus tabel |
| `--r-sm` | `8px` | Input, select, tombol kecil, chip filter |
| `--r-md` | `12px` | Tombol utama, kartu ringkas, baris item terpadu |
| `--r-lg` | `16px` | Kartu ringkasan utama, container upload, modal desktop |
| `--r-sheet` | `18px 18px 0 0` | Bottom sheet pada mobile `< 768px` |
| `--r-pill` | `9999px` | Hanya untuk **progress bar**, **toggle switch**, atau **1 chip filter aktif** (bukan tombol aksi atau kartu) |

---

## 5. Elevation & Shadow

| Level | Light Mode | Dark Mode | Penggunaan |
| :--- | :--- | :--- | :--- |
| **Level 0 (Flat)** | `box-shadow: none; border: 1px solid var(--bdr-default)` | `box-shadow: none; border: 1px solid var(--bdr-default)` | Kartu item list, kotak info, tabel |
| **Level 1 (Raised)** | `0 1px 3px rgba(15,23,42,0.06), 0 1px 2px rgba(15,23,42,0.04)` | `border: 1px solid var(--bdr-default)` + `--bg-surface` lebih terang | Kartu KPI, form setup, tombol sekunder |
| **Level 2 (Sticky)** | `0 -4px 16px rgba(15,23,42,0.08)` | `border-top: 1px solid var(--bdr-strong)` | Bottom Nav, sticky action bar STO |
| **Level 3 (Modal/Toast)** | `0 16px 40px rgba(15,23,42,0.18)` | `0 16px 40px rgba(0,0,0,0.55); border: 1px solid var(--bdr-strong)` | Modal dialog, Bottom sheet, Toast |

---

## 6. Icon System

- **Ukuran Standar:** `16px` (dalam tombol/badge), `20px` (navigasi rail/bottom nav & header kontrol), `24px` (empty state / dropzone).
- **Gaya:** Inline SVG `fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"`.
- **Aturan Semantik:** Ikon tidak pernah berdiri sebagai hiasan warna-warni; selalu ditempatkan `8px` di samping teks atau memiliki `aria-label` yang jelas jika tombol ikon tunggal.

---

## 7. Button Variants & Target Sentuh

Semua tombol interaktif wajib memiliki tinggi/luas sentuh minimal **`44px × 44px`** (tombol aksi utama lapangan `48px`).

| Varian | Tampilan Visual | Penggunaan |
| :--- | :--- | :--- |
| **`.btn-primary`** | Latar `--accent`, teks putih kontras tinggi, bold | Aksi utama 1 per layar/area (`Mulai STO`, `Simpan Hitungan`, `Selesai & Kunci STO`, `Simpan ke Cloud`) |
| **`.btn-secondary`** | Latar `--bg-surface`, border `1px solid var(--bdr-strong)`, teks `--tx-primary` | Aksi penting setara (`Export PDF`, `Export Excel`, `Tambah Item Baru`, `Batal`) |
| **`.btn-ghost`** | Latar transparan, teks `--accent` atau `--tx-secondary` | Aksi tersier/kembali (`Lihat Rincian`, `Reset Filter`, tombol tutup) |
| **`.btn-danger`** | Latar `--status-err-bg` (atau solid `--status-err` di modal konfirmasi hapus), teks `--status-err` / putih | Hapus gudang, hapus draft, tutup paksa Sesi Bersama |
| **`.btn-icon`** | Kotak `44px × 44px` (`min-width: 44px; min-height: 44px`), radius `--r-sm` | Tombol Kalkulator di Mode Jalan, tombol Back, tombol Tutup Modal, tombol Hapus Baris |

---

## 8. Input & Form Controls

- **Penyeragaman Class (`.field-input`, `.field-select`):** Menghapus seluruh inline style input di Search, Filter Lokasi, dan Pengaturan.
- **Ukuran:** Tinggi `44px` (mobile `48px` untuk input Qty utama), padding horizontal `12px`, radius `--r-sm`, font `16px` di mobile (`14px` di desktop).
- **Input Numerik STO (`inputmode="decimal"`):** Mendukung angka desimal cepat dari keyboard ponsel, teks rata kanan/tengah dalam `tabular-nums`, tombol Kalkulator menempel rapi di sisi kanan dengan jarak aman atau sebagai grup input `44px`.
- **Upload Dropzone (`.upload-zone`):** Border `2px dashed var(--bdr-strong)`, mendukung klik **serta** event nyata `dragenter`, `dragover`, `dragleave`, `drop` dengan kelas `.is-dragover` (`border-color: var(--accent); background: var(--accent-tint)`).

---

## 9. Cards (Anti-"Cards Within Cards")

- **Single-Layer Principle:** Satu baris item STO (`renderGroupRow` / item rincian) hanya boleh memiliki **1 bingkai luar**. Sub-informasi di dalamnya (Lokasi, Batch, Qty Sistem, Qty Hitung) dipisahkan menggunakan **whitespace, tipografi kontras, dan garis divider tipis `1px`**, bukan membungkus kartu kecil dengan `border-left: 4px` lagi di dalamnya.
- **Kartu Stat (`stat-tile`):** Rata kiri-atas dengan label `12px` (`--tx-muted`) dan angka besar `20–24px` (`tabular-nums`), tanpa sub-teks `9px`.
- **Kartu Item STO:** Menampilkan maksimal 4 informasi pindaian cepat saat tertutup:
  1. Kode Barang (`monospace`) + Badge Status (`Match`/`Minor`/`Major`/`Belum`)
  2. Nama Barang (`max 2 baris`)
  3. Lokasi & Qty Sistem vs Qty Hitung
  4. Kontrol Input cepat atau tombol Buka Rincian

---

## 10. Navigation Components

- **Mobile Bottom Navigation (`< 768px`):**
  - 5 item sejajar rata (`Beranda`, `Gudang`, `STO`, `Riwayat`, `Setting`), tinggi `62px + env(safe-area-inset-bottom)`.
  - Item aktif ditandai dengan indikator pill tipis di atas/belakang ikon (`--accent-tint`) + ikon & label `12px` ber-weight `700` warna `--accent`.
  - Tanpa FAB mengambang dan tanpa animasi berdenyut.
- **Desktop Left Rail (`>= 768px`):**
  - Tablet (`768–1023px`): Lebar `76px`, ikon `20px` + label ringkas `12px` di bawahnya.
  - Desktop (`>= 1024px`): Lebar `232px`, logo & nama gudang di atas, daftar navigasi vertikal dengan target tinggi `44px`, dan tombol `Setting` serta indikator versi/koneksi di bagian bawah.
- **Top Context Header:**
  - Menampilkan judul halaman atau nama gudang aktif, badge status sinkronisasi (`Online` / `Offline` / `Draft Lokal`), dan tombol cepat **Mode Malam** (`44×44px`).

---

## 11. Tables & Data Visualization

- **Adaptasi Dual-Mode untuk Daftar & Riwayat:**
  - **Mobile (`< 768px`):** Tampilan daftar kartu ringkas terstruktur (maksimal 2 kolom angka sejajar di kanan dengan `tabular-nums`) agar **nol horizontal scroll**.
  - **Desktop (`>= 768px`):** Menggunakan `<table>` responsif standar untuk **Pratinjau Upload Excel**, **Riwayat Sesi**, dan **Tabel Selisih Hasil STO**:
    - Header kolom sticky dengan latar `--bg-subtle`, border bawah `1px solid var(--bdr-strong)`.
    - Kolom teks rata kiri; seluruh kolom angka (`Sistem`, `Fisik`, `Selisih`, `IRA%`) rata kanan dengan `tabular-nums`.
    - Baris berstatus `Major` / `Critical` mendapat penanda kiri halus `3px solid var(--status-err)` + badge berikon+teks.
- **Visualisasi Progres STO:**
  - Progress bar tinggi `8px` radius penuh (`--r-pill`), label persentase & jumlah terhitung (`142 / 200 item — 71%`) berada tepat di atasnya dalam `12px` `tabular-nums`.

---

## 12. Modal & Dialog

- **Mobile (`< 768px`):** Muncul sebagai **Bottom Sheet** (`border-radius: 18px 18px 0 0`) dengan handle bar atas kecil, tinggi maks `90dvh`, konten internal dapat di-scroll dengan footer tombol tetap terlihat (`sticky`).
- **Desktop (`>= 768px`):** Muncul terpusat di layar (`max-width: 540px` untuk konfirmasi/tambah item; `max-width: 720px` untuk Rincian Sesi/Riwayat dan Kalkulator Multi-Lokasi).
- **Aksesibilitas Modal:**
  - Wajib `role="dialog" aria-modal="true"`.
  - Tombol tutup (`×`) minimal `44px × 44px` dengan `aria-label="Tutup dialog"`.
  - Mendukung tombol `Escape` untuk menutup dan mengembalikan fokus ke tombol pemicu.

---

## 13. Toast & Notification

- **Inline Status Banner (Sinkronisasi / Offline):** Menempati slot tetap di bawah header atau di atas bar STO (bukan menutupi tombol Back/Input), kontras ≥ 4.5:1.
- **Toast Feedback (`role="status" aria-live="polite"`):** Muncul singkat `2.5–3.5 detik` di sudut kanan atas (desktop) atau di atas Bottom Nav (mobile, `bottom: 76px`) sehingga tidak menutupi judul maupun input aktif.

---

## 14. Loading Skeleton

Menggantikan teks polos `"Memuat sesi..."` atau layar kosong dengan kerangka statis/lembut:
- Menggunakan blok placeholder (`--bg-subtle` di atas `--bg-surface`, radius `--r-sm`) menyerupai tinggi asli **Stat Card (`72px`)**, **Baris Gudang (`68px`)**, dan **Baris Riwayat (`84px`)** untuk mencegah lompatan layout (*CLS*).
- Animasi *pulse* sangat halus (`opacity 0.55 → 0.9`, `1.4s`), dan otomatis **berhenti total** jika `@media (prefers-reduced-motion: reduce)` aktif.

---

## 15. Empty & Error States

| Kondisi | Struktur Komponen Standar |
| :--- | :--- |
| **Empty State (Hasil Pencarian Kosong / Belum Ada Riwayat)** | Ikon netral `32px` + Judul tegas (`"Tidak ada item yang cocok"`) + Subjudul 1 kalimat + **1 tombol pemulihan** (`"Reset Filter"` atau `"Tambah Item Tak Tercatat"`). |
| **Error State (Gagal Sync / File Excel Tidak Valid)** | Kotak berlatar `--status-err-bg` dengan border `1px solid var(--status-err)` + Ikon peringatan + Pesan kesalahan spesifik dalam bahasa Indonesia yang jelas + tombol **`"Coba Lagi"`** atau **`"Download Template"`**. |

---

## 16. Matriks 6 Interactive States (Wajib Konsisten di Seluruh Komponen)

Setiap komponen interaktif (Tombol, Input/Select, Tab Navigasi, Kartu yang dapat diklik, Baris Tabel interaktif, Dropzone, Toggle/Chip) wajib mendefinisikan keenam state berikut:

| Komponen | Default | Hover *(Desktop Pointer)* | Active *(Tekan)* | Focus (`:focus-visible`) | Disabled | Loading |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Button** | Latar `--accent`, teks kontras tinggi | Latar `--accent-hover` | `transform: scale(0.985)` + latar sedikit lebih gelap | `outline: 3px solid var(--accent); outline-offset: 2px` | Opacity `0.48`, `cursor: not-allowed`, tanpa bayangan | Teks diganti/disertai spinner `16px` + teks status (`"Menyimpan..."`), interaksi dikunci |
| **Secondary / Ghost Button** | Latar `--bg-surface` / transparan, border `--bdr-strong` | Latar `--bg-hover` | `transform: scale(0.985)` + latar `--bg-subtle` | `outline: 3px solid var(--accent); outline-offset: 2px` | Opacity `0.45`, `cursor: not-allowed` | Spinner `16px` + `pointer-events: none` |
| **Text / Numeric Input & Select** | Latar `--bg-surface`, border `1px solid var(--bdr-strong)` | Border `--tx-muted` | Border `--accent` | `border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-tint)` | Latar `--bg-subtle`, teks `--tx-muted`, `cursor: not-allowed` | Border tetap, ikon spinner mikro di sisi kanan (mis. cek koneksi/pencarian server) |
| **Nav Item (Bottom Nav / Rail)** | Teks/ikon `--tx-muted`, latar transparan | Latar `--bg-hover`, teks `--tx-primary` | Latar `--accent-tint` | `outline: 2px solid var(--accent); outline-offset: -2px` | Opacity `0.4` *(jika fitur terkunci oleh role)* | Tidak relevan *(kecuali transisi data halaman ditangani skeleton konten)* |
| **Chip Filter / Toggle Mode** | Latar `--bg-surface`, border `--bdr-default`, teks `--tx-secondary` | Latar `--bg-hover` | `transform: scale(0.98)` | `outline: 2px solid var(--accent); outline-offset: 2px` | Opacity `0.45` | Tidak relevan *(jika toggle async, tampilkan spinner kecil sebelum status berpindah)* |
| **Clickable Card / List Row** | Latar `--bg-surface`, border `--bdr-default` | Latar `--bg-hover`, border `--bdr-strong` | Latar `--bg-subtle` | `outline: 2px solid var(--accent); outline-offset: 2px` | Opacity `0.5`, tanpa pointer | Digantikan oleh komponen **Loading Skeleton** |
| **Upload Dropzone** | Border `2px dashed var(--bdr-strong)`, latar `--bg-subtle` | Latar `--bg-hover`, border `--accent` | Latar `--accent-tint` | `outline: 3px solid var(--accent); outline-offset: 2px` | Opacity `0.5`, pointer none | Progress/status parsing + tombol unggah disabled |
