# 03. Analisis & Matriks Perbandingan Referensi UI/UX

---

## 1. Kriteria & Bobot Penilaian

Penilaian dilakukan menggunakan skala **1–10** pada 8 kriteria sesuai bobot prioritas berikut:

| Kriteria | Bobot | Fokus Evaluasi untuk RDI-STO |
| :--- | :---: | :--- |
| **Usability** | 20% | Kecepatan input hitung stok, minim salah ketuk, mudah dipahami operator baru |
| **Kesesuaian dengan fungsi aplikasi** | 20% | Kecocokan terhadap STO batch/lokasi, toleransi IRA%, offline, dan Sesi Bersama |
| **Navigasi dan user flow** | 15% | Kejelasan alur Setup → Hitung → Review Selisih → Selesai/Export tanpa jalan buntu |
| **Mobile experience** | 15% | Ergonomi satu tangan, ukuran touch target, efisiensi di HP saat berjalan di rak |
| **Visual hierarchy** | 10% | Kejelasan kode barang, lokasi, selisih vs toleransi tanpa kebisingan visual |
| **Konsistensi design system** | 10% | Keteraturan komponen, token warna, light/dark mode, dan state interaktif |
| **Accessibility** | 5% | Kontras WCAG AA, keterbacaan font, dukungan keyboard/zoom, tidak hanya mengandalkan warna |
| **Responsiveness** | 5% | Kemampuan beradaptasi alami dari HP sempit (`360px`) hingga layar desktop (`1440px`) |

---

## 2. Matriks Penilaian Kuantitatif (Skor 1–10)

> **Catatan:** Skor di bawah merupakan evaluasi analitis berdasarkan kapabilitas antarmuka dan pedoman resmi masing-masing referensi terhadap konteks unik **RDI-STO** (PWA vanilla HTML/CSS/JS + Google Sheets), **bukan** hasil pengujian laboratorium pengguna nyata.

| Referensi | Usab. (20%) | Fungsi (20%) | Nav/Flow (15%) | Mobile (15%) | Hierarki (10%) | Design Sys (10%) | A11y (5%) | Resp. (5%) | **Nilai Akhir** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. Odoo Inventory / Barcode** | 8.5 | 9.0 | 8.5 | 9.0 | 8.0 | 7.5 | 7.5 | 7.5 | **8.43** |
| **2. Shopify POS Stock Counts** | 9.0 | 8.0 | 9.5 | 9.0 | 8.5 | 8.5 | 8.0 | 8.0 | **8.68** |
| **3. SAP Fiori (Inventory & Table)** | 7.0 | 9.0 | 8.0 | 7.5 | 8.5 | 9.5 | 9.0 | 9.0 | **8.23** |
| **4. inFlow Inventory Mobile** | 8.5 | 8.5 | 8.5 | 8.5 | 8.0 | 7.5 | 7.5 | 7.5 | **8.25** |
| **5. Sortly Mobile** | 9.0 | 5.5 | 8.0 | 9.0 | 8.5 | 8.0 | 7.5 | 7.0 | **7.78** |
| **6. Cin7 WMS / Zoho Mobile** | 7.5 | 8.5 | 8.0 | 8.0 | 7.5 | 7.5 | 7.0 | 7.5 | **7.85** |
| **7. IBM Carbon Design System** | 7.5 | 8.0 | 8.0 | 6.5 | 9.0 | 9.5 | 9.5 | 9.5 | **8.08** |
| **8. Google Material Design 3** | 8.5 | 7.5 | 8.5 | 9.5 | 8.5 | 9.5 | 9.0 | 9.5 | **8.63** |
| **9. Apple HIG** | 9.0 | 7.0 | 8.5 | 9.5 | 9.0 | 9.0 | 9.0 | 8.0 | **8.55** |
| **10. Dribbble / Mobbin / Page Flows** | 7.0 | 6.5 | 7.5 | 8.0 | 7.5 | 6.5 | 5.5 | 7.0 | **7.05** |
| *(Pembanding)* **RDI-STO Saat Ini** | 6.5 | 8.5 | 6.5 | 7.0 | 5.5 | 5.0 | 4.5 | 3.5 | **6.45** |

*Rumus verifikasi:* `0.20*U + 0.20*F + 0.15*N + 0.15*M + 0.10*H + 0.10*D + 0.05*A + 0.05*R`.
Contoh **Shopify POS Stock Counts**: `(0.2×9.0) + (0.2×8.0) + (0.15×9.5) + (0.15×9.0) + (0.1×8.5) + (0.1×8.5) + (0.05×8.0) + (0.05×8.0) = 1.80 + 1.60 + 1.425 + 1.35 + 0.85 + 0.85 + 0.40 + 0.40 = 8.675 → 8.68`.

---

## 3. Evaluasi Kelebihan & Kekurangan per Pendekatan

| Kelompok Pendekatan | Kelebihan Utama | Kekurangan / Risiko jika Dipakai Mentah |
| :--- | :--- | :--- |
| **Shopify POS Stock Counts + Odoo Barcode** | Alur hitung cepat, tahap review selisih terpisah sebelum final, umpan balik instan tanpa *blocking spinner*. | Terlalu retail-sentris (Shopify) atau butuh pelatihan lebih dalam untuk layar padat ERP (Odoo). |
| **Material Design 3 + Apple HIG** | Ergonomi ibu jari, navigasi adaptif (Bottom Nav → Rail), target sentuh `≥44–48px`, Mode Malam rapi. | Terkadang kurang memberi aturan ketat untuk tabel/angka densitas tinggi dan klasifikasi variance gudang. |
| **SAP Fiori + IBM Carbon** | Hierarki angka & selisih luar biasa jelas, pola *expandable row* sangat kuat, kontras WCAG AA ketat. | Jika dipakai 100% di mobile terasa kaku dan terlalu "enterprise berat" untuk tim operasional yang butuh kecepatan. |
| **Sortly** | Sangat ramah pengguna baru, bersih, nol intimidasi. | Tidak sanggup menampung kebutuhan batch, multi-lokasi, dan toleransi selisih STO manufaktur. |
| **Dribbble / Behance Concepts** | Visual segar, ide *progress bar* dan *empty state* menarik. | Banyak mengabaikan kontras teks, nama barang panjang, dan kondisi layar desktop/tablet nyata. |

---

## 4. Jawaban Pertanyaan Analisis Kritis

1. **Mana yang paling mudah digunakan?**
   - **Sortly** dan **Shopify POS Stock Counts** unggul dalam kemudahan penggunaan langsung tanpa pelatihan panjang. Untuk RDI-STO, pola *progressive disclosure* (ringkas saat tertutup, detail terbuka saat perlu) membuat pengguna baru tidak kewalahan.
2. **Mana yang paling efisien untuk menghitung stok nyata?**
   - **Odoo Barcode** dan **Shopify Stock Counts**: memisahkan fase **fokus input cepat** dari fase **review selisih & penguncian**, serta mempertahankan kursor/fokus tanpa layar penuh hiasan.
3. **Mana yang paling cocok untuk target pengguna RDI-STO (Operator HP + Admin Desktop)?**
   - Tidak ada satu produk tunggal yang sempurna di kedua sisi. Kombinasi terbaik adalah **ergonomi alur & mobile dari Shopify/Odoo + M3/HIG** untuk operator di lantai gudang, dipadukan dengan **tata letak tabel/ringkasan responsif dari IBM Carbon/SAP Fiori** untuk admin di desktop.
4. **Mana yang paling mudah dikembangkan & dipelihara pada teknologi saat ini (Vanilla HTML/CSS/JS PWA + Apps Script)?**
   - Pendekatan **Design Tokens CSS (`:root` + `body.dark`) terstruktur terinspirasi M3 + Carbon**: hanya mengandalkan CSS custom properties dan komponen HTML bersih, tanpa perlu menginstal React, Tailwind build step, atau framework berat yang bertabrakan dengan arsitektur *single-file offline PWA* saat ini.
5. **Mana yang memiliki kompromi paling sedikit?**
   - **Hibrida Terarah ("Operational Industrial SaaS + Mobile-First Touch Ergonomics")**: menggabungkan kekuatan *Workflow Clarity* (8.68), *Mobile Adaptation* (8.63), dan *Data Readability* (8.23) sekaligus membuang kelebihan kompleksitas ERP maupun dekorasi *fintech* yang mengganggu.
