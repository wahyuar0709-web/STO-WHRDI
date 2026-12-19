# agents.md — Aturan Wajib Engineering Agent (RDI-STO)

Setiap engineering agent yang membaca, memodifikasi, atau mengaudit repositori **RDI-STO** wajib mematuhi aturan kerja berurutan **Bikin → Tes → Review** di bawah ini sebelum menyatakan tugas selesai. Panduan teknis lengkap mengenai arsitektur, skema Google Sheets, dan invarian logika bisnis berada di [`agent.md`](./agent.md).

---

## Alur Wajib: Bikin → Tes → Review

### 1. BIKIN (Implementasi Terarah)
1. **Pahami Konteks & Kontrak Data**: Periksa bagian terkait di `index.html`, `Code.gs`, `server.js`, dan `agent.md` sebelum menulis perubahan agar kontrak frontend ↔ backend tidak rusak.
2. **Jaga Konsistensi Unit Evaluasi & Offline-First**:
   - Pastikan perhitungan `evalUnits`, varians, `IRA %`, tampilan UI, export PDF/Excel, serta sinkronisasi `_Ringkasan_STO`/`_Hasil_STO` selalu menghasilkan angka yang identik.
   - Pertahankan penyimpanan lokal terlebih dahulu (`StoLocalDB` / IndexedDB) sebelum sinkron jaringan (`ScriptLock`).
3. **Perubahan Bersih & Aman**:
   - Gunakan `escapeHtml(...)` untuk semua nilai dinamis di HTML template frontend dan `sanitizeCell(...)` di `Code.gs` untuk mencegah *formula injection*.
   - Pertahankan CSP ketat (`unsafe-eval` dilarang) dan *allowlist* `PUBLIC_FILES` di `server.js` (file backend/dokumentasi termasuk `agents.md` dan `agent.md` wajib tetap `404` dari publik).
   - **Jangan** menyisipkan API key, password, token, email pribadi, atau ID Spreadsheet ke kode. Pertahankan `CLOUD_URL` `/exec` yang tertanam di `index.html`.
4. **Sinkronisasi Versi**:
   - Setiap perubahan di `index.html` atau `xlsx-worker.js` wajib menaikkan `APP_VERSION` (`#about-app-version`) dan `CACHE_NAME` di `sw.js`.
   - Setiap perubahan di `Code.gs` wajib menaikkan `BACKEND_VERSION` dan riwayat versi di header file.

### 2. TES (Verifikasi Teknis & Fungsional)
1. **Lint & Build**: Jalankan `npm run lint` (`node --check server.js`) dan `npm run build` — keduanya harus lulus tanpa galat.
2. **Validasi Sintaks Menyeluruh**: Uji parse menggunakan Node `vm.Script` pada `Code.gs`, seluruh blok `<script>` inline di `index.html`, `sw.js`, `server.js`, dan `xlsx-worker.js`.
3. **Verifikasi Tombol, Form, & Handler**: Pastikan seluruh `onclick`/`onchange`/`oninput`/`onkeydown` statis maupun dinamis di `index.html` merujuk pada fungsi yang terdefinisi, dan validasi ID elemen UI penting tersedia.
4. **Uji Perilaku & Data Nyata**:
   - Jalankan uji perilaku untuk fitur/perbaikan yang disentuh (termasuk validasi form, edge case Mode Daftar / Mode Jalan / Sesi Bersama).
   - Jika menyentuh `packSessionRowsV2`, `splitDataJson`, `readDataJson`, atau `unpackSessionRows`, jalankan uji *round-trip* minimal **6.500+ baris** untuk memverifikasi kompresi dan pemecahan chunk.

### 3. REVIEW (Audit Kualitas, Keamanan, & Kesiapan Rilis)
1. **Audit Perubahan & Edge Case**: Tinjau ulang alur menu, tombol, modal, keyboard (`Enter`/`Escape`), *loading/disabled state* (anti double-submit), dan error handling agar tidak ada kondisi macet atau regresi.
2. **Audit Privasi & Keamanan**: Pastikan tidak ada kredensial/rahasia bocor, tidak ada berkas sensitif yang ikut terekspos publik oleh `server.js`, dan `CLOUD_URL` `/exec` tetap utuh.
3. **Checklist Deploy**: Jika `Code.gs` ikut berubah, ingatkan pengguna secara eksplisit untuk memperbarui deployment di Google Apps Script via **Deploy → Manage deployments → Edit → Version: New version → Deploy** (jangan membuat *New deployment* baru agar URL `/exec` tidak berubah).
