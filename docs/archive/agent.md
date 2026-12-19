# agent.md — Panduan Teknis & Kontrak Rekayasa RDI-STO

Dokumen ini menjadi acuan bagi engineering agent dan maintainer saat mengubah, mengaudit, atau memverifikasi repositori **RDI-STO** (*Warehouse Stock Taking PWA*).

---

## 1. Gambaran Arsitektur

RDI-STO adalah aplikasi PWA offline-first untuk penghitungan stok fisik gudang (*Stock Take Opname / STO*) dengan database **Google Sheets** yang diakses melalui **Google Apps Script Web App (`Code.gs`)**.

- **Frontend (`index.html`, single-file SPA + `xlsx-worker.js`)**: Antarmuka mobile & desktop, penyimpanan lokal **IndexedDB (`StoLocalDB`)** + `localStorage`, Mode Sendiri, Mode Jalan, Sesi Bersama multi-perangkat, export PDF (`jspdf.min.js`) & Excel (`xlsx.min.js` + Web Worker).
- **Backend (`Code.gs` v4.2)**: Satu file Google Apps Script terpadu (`doPost`/`doGet`) yang menangani autentikasi operator/admin, manajemen gudang & master material, draft/final STO, Sesi Bersama (`_Counts`), serta pembentukan tabel laporan siap baca (`_Ringkasan_STO` & `_Hasil_STO`).
- **Host HTTP Opsional (`server.js`)**: Server Express pada port `3000` dengan *explicit route allowlist* untuk menyajikan shell PWA dan membaca variabel lingkungan opsional `STO_CLOUD_URL` lewat `/app-config.json`. **File backend/dokumentasi (`Code.gs`, `package.json`, `server.js`, `.env`, `README.md`, `agent.md`) sengaja diblokir (`404`) dari publik.**
- **Offline Cache (`sw.js`, `manifest.json`)**: Service Worker dengan strategi *Network-First* untuk HTML dan *Cache-First* untuk aset JS/ikon statis (bypass `/app-config.json`).

---

## 2. Peta Berkas Repositori

| Berkas | Peran | Catatan Penting |
|---|---|---|
| `index.html` | Seluruh UI, CSS, dan logika JS frontend | CSP ketat (`script-src 'self' 'unsafe-inline'`, larang `eval`/`unsafe-eval`). |
| `Code.gs` | Backend tunggal Google Apps Script (`v4.2`) | Salin utuh ke editor Apps Script; jangan duplikasi dengan file `.gs` lain. |
| `server.js` | Server Express statis + `/app-config.json` | Hanya boleh menyajikan berkas dalam `PUBLIC_FILES`, `sw.js`, dan `index.html`. |
| `sw.js` | Service Worker PWA offline | **Wajib naikkan `CACHE_NAME`** (`rdi-sto-vX.YY`) setiap kali mengubah aset frontend. |
| `xlsx-worker.js` | Web Worker parsing file `.xlsx`/`.xls`/`.csv` | Dijalankan off-thread saat upload data master besar. |
| `xlsx.min.js`, `jspdf.min.js` | Library vendor SheetJS & jsPDF | Jangan modifikasi manual. |
| `manifest.json`, `metadata.json` | Metadata PWA & AI Studio applet | Jaga keselarasan `name` & `description`. |
| `agents.md`, `agent.md` | Aturan wajib (`Bikin → Tes → Review`) & panduan teknis | Diblokir dari akses publik oleh `server.js` (`404`). |
| `.env.example`, `.gitignore` | Template env & proteksi file sensitif Git | Jangan pernah commit `.env`, kunci rahasia, atau tangkapan layar uji. |

---

## 3. Keamanan & Kebersihan Repositori (Wajib Ditaati)

1. **Zero Hardcoded Secrets & Credentials**:
   - **Jangan** menanam API key, OAuth client secret, token akses, password asli, ID Google Spreadsheet (`docs.google.com/spreadsheets/d/...`), atau email pribadi ke dalam `index.html`, `Code.gs`, `README.md`, maupun skrip lain.
   - Konstanta `CLOUD_URL` (`https://script.google.com/macros/s/.../exec`) **memang sengaja ditanam di `index.html`** agar operator cukup login tanpa konfigurasi URL manual (tetap dilindungi autentikasi token di `Code.gs`; bila diperlukan, `STO_CLOUD_URL` juga dapat dipakai via `server.js` atau menu **Pengaturan → Cloud Sync URL**).
2. **Autentikasi & Otorisasi Server-Side (`Code.gs`)**:
   - Password di-hash **SHA-256 + random salt** di `Code.gs`; tidak pernah disimpan plaintext.
   - Semua action selain `login` wajib memverifikasi token (`verifyToken`, masa berlaku `TOKEN_TTL_MS = 24 jam`).
   - Action sensitif (`admin*`, `upsertMaster`, `createAccount`) wajib memeriksa `auth.role === 'admin'` di server.
   - Fungsi bootstrap `ADMIN_createFirstAdmin()` dan `ADMIN_resetPassword()` wajib tetap memakai sentinel `'GANTI_PASSWORD_INI'` di repositori dan menolak dijalankan sebelum diganti minimal 8 karakter.
3. **Proteksi Input & DOM**:
   - Gunakan `escapeHtml(...)` untuk setiap string dinamis sebelum masuk ke HTML template di `index.html`.
   - Gunakan `sanitizeCell(...)` di `Code.gs` sebelum menulis teks user ke Google Sheets untuk mencegah *formula injection* (`=`, `+`, `-`, `@`).
   - Pertahankan *Content-Security-Policy* pada `index.html` (`unsafe-eval` dilarang).
4. **Static Exposure Boundary (`server.js`)**:
   - Jangan pernah mengganti rute allowlist `PUBLIC_FILES` di `server.js` menjadi `express.static(__dirname)` karena akan mengekspos `Code.gs`, `.env`, `package.json`, dan konfigurasi internal ke publik.

---

## 4. Skema Database Google Sheets

Urutan & kode warna tab dijaga oleh `organizeSpreadsheetLayout(ss)` dan `ADMIN_rapikanSpreadsheet()`:

1. **Tab Laporan (Depan, Hijau)**:
   - `_Ringkasan_STO`: 1 baris per sesi `final` (Tanggal, ID Sesi, Gudang, Perusahaan, Tipe STO, PIC/Peserta, Toleransi, Blind Count, Total, Terhitung, Sesuai, Lebih, Kurang, Hitung Ulang, IRA %, Cut-Off, Status).
   - `_Hasil_STO`: 1 baris per unit penilaian (`evalUnits`) untuk setiap sesi `final`, tersinkron 100% dengan angka di `_Ringkasan_STO` dan diurutkan dari selisih paling kritis di atas.
2. **Tab Master Gudang (Tengah, Biru/Alfabetis)**:
   - 1 sheet per gudang dengan header wajib `MASTER_HEADERS`:
     `Material Code`, `Material Name`, `Spesifikasi`, `Tanggal Kedatangan`, `Batch`, `Lokasi`, `Stok Inventory`, `Unit`, `Supplier`.
   - Kolom kode/teks/tanggal diformat teks `'@'` (tanggal dinormalisasi `'yyyy-MM-dd'`) dan stok diformat `'#,##0.##'`.
3. **Tab Teknis Sistem (Kanan, Abu-abu — masuk `RESERVED_SHEETS`)**:
   - `_Sessions`: Metadata sesi (`status`: `draft` | `shared` | `final` | `aborted`) + `docConfig` + `dataJson` + kolom overflow dinamis `dataJson_2` s.d. `dataJson_60`.
   - `_Counts`: Antrean hitungan *real-time* Sesi Bersama (`status = 'shared'`) per `eid` unik, disertai `seq`, `deleted`, `operator`, dan `tagNo`. Catatan hanya dipindah ke `_Ringkasan_STO`/`_Hasil_STO` saat pembuat/admin menutup sesi via **Selesai STO** (`sharedFinish`).
   - `_Users`, `_Tokens`, `_Config`, `_AuditLog`: Akun & hash, token sesi, pengaturan global (`tolerancePercent`, `blindCount`, `company`, `compactSession`), serta log audit mutasi.

---

## 5. Invarian Logika Bisnis (Jangan Dirubah Sembarangan)

1. **Konsistensi Unit Penilaian (`evalUnits` ↔ `syncReadableSessionOutputs`)**:
   - Pada sesi `walk` / `shared` (`r.walk === true`), baris dengan `Material Code + Batch` yang sama (`rowGroupKeyBackend` di `Code.gs`, `gkey` di `index.html`) dikonsolidasi menjadi **satu unit evaluasi** (menjumlahkan stok sistem & stok fisik lintas lokasi).
   - Semua statistik UI, laporan PDF/Excel, `_Ringkasan_STO`, dan `_Hasil_STO` **harus** menghasilkan angka Total, Sudah Dihitung, Sesuai, Lebih, Kurang, Hitung Ulang, dan IRA yang identik.
2. **Kapasitas Data & Kompresi (`__v: 2`)**:
   - Batas aman 1 sel Google Sheets adalah `< 50.000` karakter (`SHEET_CELL_CHUNK = 48000`).
   - Untuk sesi `> 350` baris, `packSessionRowsV2` (`Code.gs`) dan `encodeSessionDataJson(..., true)` (`index.html`) mengompresi payload menjadi format `{ __v: 2, cols, rows }` dengan pengurutan kolom berdasarkan frekuensi dan pemangkasan `null` ekor.
   - Kapasitas multi-kolom saat ini hingga **`DATAJSON_MAX_CHUNKS = 60`** (**`2.880.000` karakter**). Nilai `DATAJSON_MAX_CHARS` di `Code.gs` dan `index.html` harus selalu sama.
   - Operasi finalisasi / payload besar (`status === 'final'` atau `> 150 KB`) dan `listActiveSessions` memakai timeout klien lebih panjang (`90 detik` / `30 detik`) untuk mengantisipasi *cold start* Apps Script dan gudang besar (> 6.500 baris).
3. **Resiliensi Offline & Pembersihan Draft Lokal**:
   - Semua ketikan disimpan ke `StoLocalDB` (IndexedDB) terlebih dahulu sebelum sinkron jaringan (`ScriptLock` 10 dtk di `Code.gs`).
   - Sesi `final` bersifat **permanen/immutable** (`handleSaveSession` mengabaikan draft terlambat yang datang setelah `final`).
   - Saat memuat status live (`homeLoadLiveSessions`) atau mem-flush antrean (`flushPendingStoSessions`), sisa draft lokal yang sudah tidak ada di server (`rec.synced === true`), gudang yatim, atau draft kosong `0` hitungan > 12 jam otomatis dibersihkan agar tidak menjadi entri hantu di Beranda.

---

## 6. Alur Wajib Setiap Perubahan: Bikin → Tes → Review

Setiap perubahan fitur, perbaikan bug, maupun pembaruan konfigurasi **wajib** melewati 3 tahap berurutan berikut sebelum dinyatakan selesai:

### Tahap 1 — Bikin (Implementasi Terarah)
1. **Pahami konteks & invarian**: Periksa bagian terkait di `index.html`, `Code.gs`, `server.js`, dan skema Google Sheets (Bagian 4 & 5) agar perubahan tidak merusak kontrak frontend ↔ backend.
2. **Perubahan minimal & aman**: Terapkan perubahan secara rapi, jaga proteksi input/DOM (`escapeHtml`, `sanitizeCell`), jangan menyisipkan API key/password/token/ID sheet, dan jaga keselarasan konstanta antar `Code.gs` dan `index.html` (pertahankan `CLOUD_URL` tertanam di `index.html`).
3. **Sinkronkan aset pendukung**: Naikkan `CACHE_NAME` di `sw.js` bila mengubah `index.html`/`xlsx-worker.js`, atau naikkan `BACKEND_VERSION` dan riwayat header di `Code.gs` bila mengubah backend.

### Tahap 2 — Tes (Verifikasi Teknis & Fungsional)
1. **Lint & Build**: Jalankan `npm run lint` (`node --check server.js`) dan `npm run build` — keduanya wajib lulus tanpa galat.
2. **Validasi Sintaks Menyeluruh**: Uji parse menggunakan Node `vm.Script` pada `Code.gs`, seluruh blok `<script>` inline di `index.html`, `sw.js`, `server.js`, dan `xlsx-worker.js` (karena `node --check server.js` tidak memeriksa Apps Script maupun `<script>` di dalam HTML).
3. **Uji Fungsional / Data Nyata**:
   - Jika menyentuh `packSessionRowsV2` / `splitDataJson` / `readDataJson` / `unpackSessionRows`, jalankan uji *round-trip* minimal **6.500+ baris** untuk memverifikasi kompresi, panjang chunk, dan keutuhan data.
   - Pastikan logika perhitungan `evalUnits`, varians, dan alur offline `StoLocalDB` tetap konsisten antara UI, PDF/Excel, dan backend.

### Tahap 3 — Review (Audit Kualitas, Keamanan, & Kesiapan Rilis)
1. **Review Perubahan (*Diff & Edge-Case Check*)**: Tinjau kembali seluruh perubahan untuk memastikan tidak ada regresi, status macet, *race condition*, atau kode mati/sisa uji yang tertinggal.
2. **Audit Keamanan & Privasi**: Pastikan tidak ada API key, password, token, email pribadi, atau ID spreadsheet yang tertanam di kode maupun ikut tercommit (`git status` / pemindaian pola rahasia), sementara `CLOUD_URL` `/exec` di `index.html` tetap utuh.
3. **Checklist Deploy**: Jika `Code.gs` ikut berubah, sertakan pengingat eksplisit kepada pengguna untuk melakukan **Deploy → Manage deployments → Edit → Version: New version → Deploy** di Google Apps Script (jangan buat *New deployment* baru agar URL `/exec` tetap sama).

---

# APPLICATION DEVELOPMENT & UI/UX QUALITY STANDARD

**Document Type:** Permanent AI Agent Instructions  
**Purpose:** Development Governance, UI/UX Quality, Anti-AI-Slop Standard, Code Integrity  
**Priority:** Mandatory  
**Applies To:** All AI Coding Agents, Autonomous Agents, AI IDEs, and Human-Assisted AI Development  
**Scope:** Entire Application — Frontend, Backend Integration, Responsive UI, Accessibility, Performance, and User Experience

---

# 1. PRIMARY DIRECTIVE

You are working on an existing application, not creating a disposable AI-generated prototype.

Your responsibility is to improve the application into a professional, coherent, functional, and deliberately designed product.

Every decision must prioritize:

1. Real user needs.
2. Functional correctness.
3. Clear information architecture.
4. Consistent visual design.
5. Excellent usability.
6. Responsive behavior across devices.
7. Accessibility.
8. Performance.
9. Maintainability.
10. Visual identity and product character.

The application must not look like a generic AI-generated interface.

Do not blindly follow popular design trends, copy reference websites, or apply fashionable visual effects without a clear purpose.

A design decision is acceptable only when it improves the actual product.

## 1.1 Core Philosophy

**Design with intention, not decoration.**

Every component, color, spacing value, icon, animation, label, card, and interaction must have a reason to exist.

The objective is not to make the interface look impressive in a screenshot.

The objective is to make the application feel like a carefully designed product when users actually operate it.

---

# 2. NON-NEGOTIABLE DEVELOPMENT RULES

These rules apply to every task.

## 2.1 Protect Existing Functionality

Never sacrifice existing functionality to achieve visual improvements.

Before changing any component, understand its role and dependencies.

Preserve:

- Existing business logic.
- Database structures.
- API contracts.
- Authentication and authorization.
- User permissions.
- Existing routes and navigation behavior.
- Form submission logic.
- Validation rules.
- Data processing.
- State management.
- Event handlers.
- Existing integrations.
- Offline and PWA functionality.
- Existing security rules.
- Existing user workflows.

Do not arbitrarily rename, remove, replace, or restructure these elements.

A visual redesign must not silently change how the application works.

## 2.2 No Unapproved Scope Expansion

Do not introduce new features simply because they seem useful.

Do not redesign unrelated screens while working on a specific task.

Do not introduce a new framework, library, dependency, state-management solution, or architectural pattern without establishing a technical reason.

Do not replace working implementations with more complicated alternatives without evidence of improvement.

## 2.3 No Destructive Changes Without Approval

Unless explicitly authorized:

- Do not delete existing files.
- Do not remove existing components.
- Do not delete database fields or collections.
- Do not modify database schemas.
- Do not change API contracts.
- Do not change authentication behavior.
- Do not modify security rules.
- Do not migrate existing data.
- Do not commit or push changes.
- Do not deploy to production.

When a requested improvement requires a potentially destructive change, explain the impact and request approval first.

## 2.4 Evidence Before Assumptions

Never claim that a feature works simply because its code appears correct.

Inspect actual implementations.

Distinguish clearly between:

- Verified facts.
- Observed problems.
- Technical assumptions.
- Potential risks.
- Recommendations.

Never invent test results, screenshots, user feedback, or implementation status.

---

# 3. ANTI-AI-SLOP DESIGN STANDARD

## 3.1 Definition

AI slop in UI/UX refers to generic, repetitive, decorative, or poorly considered design decisions that make an application feel automatically generated rather than intentionally designed.

This does not mean that a specific color, component, layout, or visual effect is automatically bad.

The important question is whether the design choice serves the product.

Evaluate design using two tests:

### Test A — Purpose Test

Ask:

- Why does this element exist?
- What user problem does it solve?
- Does it improve comprehension?
- Does it improve navigation?
- Does it communicate useful information?
- Would removing it make the experience worse?

If an element has no meaningful purpose, consider removing it.

### Test B — Product Identity Test

Ask:

- Does this design fit the application's actual purpose?
- Does it look like a deliberate design decision?
- Is it consistent with the rest of the product?
- Could this exact interface be copied into hundreds of unrelated applications without modification?

If the interface could belong to almost any product, it may lack a distinct visual identity.

---

# 4. VISUAL PATTERNS TO AVOID

Do not automatically apply the following patterns.

Use them only when there is a strong, product-specific reason.

## 4.1 Generic AI Design Patterns

Avoid:

- Unnecessary purple-to-blue gradients.
- Excessive neon glow.
- Decorative background blobs.
- Random floating circles.
- Unnecessary glassmorphism.
- Excessive blur effects.
- Cards inside cards inside cards.
- Too many rounded containers.
- Identical layouts across unrelated screens.
- Excessive whitespace without a hierarchy.
- Decorative lines and shapes without information value.
- Large hero sections that waste useful application space.
- Excessive shadows.
- Repeated gradient backgrounds.
- Unnecessary animated backgrounds.

## 4.2 Typography Problems

Avoid:

- Excessive bold typography.
- Too many font sizes.
- Random font-weight combinations.
- All-uppercase labels everywhere.
- Tiny secondary text.
- Excessively large headings.
- Low-contrast text.
- Long text inside narrow containers.
- Decorative typography that reduces readability.

Typography must establish a clear hierarchy.

A user should understand what matters first, what supports it, and what is secondary.

## 4.3 Component Problems

Avoid:

- Unnecessary metric cards.
- Decorative badges.
- Excessive status pills.
- Redundant subtitles.
- Repeated section headings.
- Unnecessary eyebrow labels.
- Excessive icon usage.
- Emoji replacing meaningful interface icons.
- Duplicate information presented in multiple places.
- Buttons that do not communicate their actual action.
- Fake loading indicators.
- Fake online or system status indicators.
- Decorative numbering without meaning.
- Tooltips for information that should already be visible.

## 4.4 Dashboard Problems

A dashboard must help users make decisions.

Avoid dashboards that merely display attractive numbers.

Every metric must answer at least one relevant question:

- What is happening?
- What is abnormal?
- What requires attention?
- What action should be taken?
- What has changed?
- What is the operational impact?

Do not add charts simply to fill empty space.

Do not create multiple visualizations showing the same information.

Do not use excessive colors to make ordinary data look important.

## 4.5 Animation Problems

Avoid:

- Unnecessary entrance animations.
- Excessive hover animations.
- Continuous pulsing effects.
- Animated gradients.
- Long transitions.
- Motion that delays interaction.
- Animations that make navigation confusing.
- Animations that cause layout shifts.

Animations must communicate state, feedback, hierarchy, or spatial relationships.

Respect `prefers-reduced-motion`.

---

# 5. PRODUCT-SPECIFIC DESIGN THINKING

Never assume that one visual style is suitable for every application.

First understand the product.

Identify:

1. Application purpose.
2. Primary users.
3. User environment.
4. Most frequent tasks.
5. Critical workflows.
6. Information users need.
7. Operational risks.
8. Most important actions.
9. Device usage patterns.
10. Business requirements.

Examples:

### Industrial / Warehouse Application

Prioritize:

- Information clarity.
- Fast data entry.
- Stock visibility.
- Status recognition.
- Operational traceability.
- Large touch targets.
- Readable tables.
- Clear scanning feedback.
- Error prevention.
- Reliable mobile operation.

### Financial Application

Prioritize:

- Numerical readability.
- Transaction clarity.
- Trust.
- Accurate summaries.
- Clear financial status.
- Error prevention.
- Accessible charts.
- Consistent monetary formatting.

### General Productivity Application

Prioritize:

- Task clarity.
- Information hierarchy.
- Navigation efficiency.
- Workflow continuity.
- Minimal cognitive load.
- Useful feedback.

These are examples, not mandatory templates.

Choose a design direction based on the actual product.

---

# 6. DESIGN SYSTEM GOVERNANCE

Before introducing new styles, inspect the existing design system.

Identify:

- Color tokens.
- Typography tokens.
- Spacing scale.
- Border radius.
- Shadows.
- Component variants.
- Button styles.
- Input styles.
- Navigation styles.
- Responsive breakpoints.
- Icon library.
- Existing layout conventions.

## 6.1 Design Tokens

Use centralized design tokens whenever the existing architecture supports them.

Example conceptual structure:

```css
:root {
  /* Colors */
  --color-background: ...;
  --color-surface: ...;
  --color-primary: ...;
  --color-secondary: ...;
  --color-text-primary: ...;
  --color-text-secondary: ...;
  --color-border: ...;
  --color-success: ...;
  --color-warning: ...;
  --color-danger: ...;

  /* Typography */
  --font-family-base: ...;
  --font-size-xs: ...;
  --font-size-sm: ...;
  --font-size-md: ...;
  --font-size-lg: ...;
  --font-size-xl: ...;

  /* Spacing */
  --space-1: ...;
  --space-2: ...;
  --space-3: ...;
  --space-4: ...;
  --space-5: ...;
  --space-6: ...;

  /* Components */
  --radius-sm: ...;
  --radius-md: ...;
  --radius-lg: ...;
}
```

This is an example, not a requirement to replace existing tokens.

Do not introduce duplicate design tokens unnecessarily.

## 6.2 Consistency

The same component must behave consistently across the application.

Examples:

- Primary buttons should have consistent visual behavior.
- Inputs should have consistent focus states.
- Status colors should have consistent meanings.
- Tables should follow consistent conventions.
- Modal behavior should be predictable.
- Navigation should remain familiar.
- Loading and error states should be consistent.

Consistency does not mean every screen must look identical.

Different screens may require different layouts to support different workflows.

---

# 7. INFORMATION ARCHITECTURE AND UX

Evaluate the application from the user's perspective.

## 7.1 Navigation

Navigation must make it easy to answer:

- Where am I?
- What can I do here?
- How do I get to another section?
- What is currently active?
- How do I return to the previous context?

Check:

- Navigation hierarchy.
- Active states.
- Mobile navigation.
- Desktop navigation.
- Breadcrumbs where appropriate.
- Back navigation.
- Route consistency.
- Navigation accessibility.

Do not create duplicate navigation systems that conflict with each other.

## 7.2 User Workflows

Evaluate complete workflows rather than isolated screens.

For each important workflow, inspect:

1. Entry point.
2. Required information.
3. User actions.
4. Validation.
5. Processing.
6. Success feedback.
7. Error feedback.
8. Final result.
9. Recovery options.

A screen is not complete just because it looks good.

It must support the entire task.

## 7.3 Forms

Forms must be easy to understand and difficult to misuse.

Evaluate:

- Label clarity.
- Required field indicators.
- Input types.
- Placeholder usage.
- Validation timing.
- Error messages.
- Disabled states.
- Loading states.
- Submission feedback.
- Duplicate submission prevention.
- Keyboard behavior.
- Mobile usability.

Never rely only on color to communicate errors.

Error messages must explain what happened and how users can resolve it.

## 7.4 Tables and Data-Heavy Screens

For data-heavy applications, prioritize usability over decoration.

Evaluate:

- Column hierarchy.
- Text readability.
- Number alignment.
- Date formatting.
- Status visibility.
- Search.
- Filtering.
- Sorting.
- Pagination.
- Empty states.
- Horizontal scrolling.
- Mobile alternatives.
- Row actions.

Do not force a complex desktop table into a narrow mobile viewport without considering usability.

---

# 8. RESPONSIVE DESIGN STANDARD

Every important screen must be evaluated on:

- Mobile.
- Tablet.
- Desktop.

Responsive design must be intentional.

Do not simply shrink desktop layouts.

## 8.1 Mobile

Check:

- Touch target sizes.
- Navigation accessibility.
- Input usability.
- Text wrapping.
- Overflow.
- Scroll behavior.
- Modal dimensions.
- Table behavior.
- Fixed bottom navigation.
- Keyboard obstruction.
- Camera and scanner interfaces.
- Button placement.
- Safe-area handling.

## 8.2 Tablet

Check:

- Content density.
- Navigation layout.
- Grid behavior.
- Table readability.
- Side panel behavior.
- Form layout.

## 8.3 Desktop

Check:

- Content width.
- Sidebar behavior.
- Header alignment.
- Table density.
- Dashboard balance.
- Keyboard navigation.
- Hover and focus states.

## 8.4 Responsive Acceptance

No important content may be:

- Cut off.
- Overlapping.
- Hidden unintentionally.
- Unreachable.
- Too small to read.
- Blocked by fixed elements.

Do not assume that a layout is responsive because CSS media queries exist.

Verify the actual rendered behavior.

---

# 9. ACCESSIBILITY STANDARD

Use WCAG 2.2 AA as the target where applicable.

Evaluate:

- Color contrast.
- Keyboard accessibility.
- Focus visibility.
- Semantic HTML.
- Accessible labels.
- Form descriptions.
- Screen-reader support.
- Alternative text.
- Touch target size.
- Reduced motion.
- Error identification.
- Heading hierarchy.

Do not use color as the only way to communicate status.

Interactive elements must be operable without relying exclusively on a mouse.

---

# 10. ICONOGRAPHY AND VISUAL ASSETS

Use a consistent icon system.

Rules:

- Prefer the icon library already installed.
- Do not mix unrelated icon styles.
- Avoid emoji as a replacement for interface icons.
- Avoid decorative icons that add no information.
- Use recognizable symbols.
- Provide accessible labels for icon-only buttons.
- Maintain consistent icon sizing and alignment.

Do not introduce new icon dependencies without justification.

Images and illustrations must support the product's purpose.

Do not use random stock illustrations merely to make the interface look attractive.

---

# 11. INTERACTION AND FEEDBACK STANDARD

Every interactive component must provide clear feedback.

Evaluate these states where applicable:

- Default.
- Hover.
- Focus.
- Active.
- Selected.
- Disabled.
- Loading.
- Success.
- Error.
- Empty.
- Offline.

Examples:

### Buttons

A button must:

- Have a clear action.
- Respond to interaction.
- Prevent accidental duplicate submissions where appropriate.
- Show loading feedback during processing.
- Show a meaningful success or error result.

### Inputs

An input must:

- Be clearly identifiable.
- Have a meaningful label.
- Show validation feedback.
- Support keyboard interaction.
- Preserve user-entered data when appropriate.

### Modals

A modal must:

- Have a clear purpose.
- Support closing appropriately.
- Handle keyboard navigation.
- Avoid accidental dismissal of critical actions.
- Preserve focus behavior.
- Work on mobile.

Never leave a decorative control that looks interactive but does nothing.

---

# 12. TECHNICAL QUALITY AND CODE INTEGRITY

UI/UX improvements must not create technical regressions.

Before editing, inspect the existing architecture.

Follow existing project conventions unless there is a verified reason to change them.

## 12.1 Code Quality

Avoid:

- Duplicate components.
- Duplicate CSS rules.
- Unnecessary inline styles.
- Excessive conditional rendering.
- Unnecessary dependencies.
- Dead code.
- Unused imports.
- Inconsistent naming.
- Uncontrolled global styles.
- Unnecessary component abstraction.
- Repeated business logic.
- Hidden side effects.

Prefer readable, maintainable implementations.

Do not over-engineer simple problems.

## 12.2 State and Data Integrity

Never alter state-management behavior casually.

Check:

- State ownership.
- Component lifecycle.
- Event handling.
- Asynchronous operations.
- Data synchronization.
- Loading states.
- Error handling.
- Race conditions.
- Duplicate submissions.
- Stale data.
- Data persistence.

Visual improvements must preserve the original data flow.

## 12.3 API and Backend Integrity

Frontend changes must preserve:

- API endpoints.
- Request methods.
- Request payloads.
- Response expectations.
- Authentication headers.
- Database interactions.
- Existing validation.
- Error-handling contracts.

If a backend modification is necessary, explain why and request approval before making it.

## 12.4 Performance

Avoid:

- Unnecessary re-renders.
- Large dependencies for small visual effects.
- Excessive DOM elements.
- Unoptimized images.
- Expensive animations.
- Blocking operations.
- Unnecessary network requests.
- Excessive JavaScript.
- Layout shifts.

Performance is part of user experience.

---

# 13. PWA-SPECIFIC REQUIREMENTS

When working on a Progressive Web Application, preserve existing PWA functionality.

Inspect:

- Web App Manifest.
- Service Worker.
- Cache strategy.
- Offline behavior.
- Installability.
- Update mechanism.
- Application icons.
- Splash screen.
- Network failure handling.
- Data synchronization.
- Offline form behavior.

Do not modify caching or service-worker behavior as a side effect of a visual redesign.

Offline and online states must be communicated accurately.

Never display a false synchronization status.

---

# 14. REQUIRED WORKFLOW

All significant changes must follow a controlled workflow.

Do not skip phases.

## PHASE 1 — UNDERSTAND

Before modifying code:

1. Inspect repository structure.
2. Identify framework and dependencies.
3. Inspect the existing application architecture.
4. Identify entry points.
5. Identify routing.
6. Identify shared components.
7. Identify styling architecture.
8. Identify design tokens.
9. Identify important workflows.
10. Identify existing technical constraints.

Output:

- Architecture overview.
- Existing design-system overview.
- Important component map.
- Workflow map.
- Potential risks.

Do not modify source code during this phase.

## PHASE 2 — AUDIT

Perform a comprehensive UI/UX audit.

Inspect every important screen and workflow.

Evaluate:

- Visual identity.
- Typography.
- Color system.
- Spacing.
- Layout.
- Navigation.
- Component consistency.
- Information hierarchy.
- Forms.
- Tables.
- Dashboards.
- Responsive behavior.
- Accessibility.
- Interaction states.
- Visual polish.
- Performance.

Identify AI-slop patterns using the standards in this document.

Output:

- UI_UX_BASELINE.md
- ANTI_SLOP_AUDIT.md
- RESPONSIVE_AUDIT.md
- ACCESSIBILITY_AUDIT.md
- VISUAL_QUALITY_SCORE.md

Each issue must include:

- Issue ID.
- Screen or component.
- Evidence.
- Problem description.
- User impact.
- Severity.
- Recommended solution.
- Potential regression risk.

Severity:

- P0 — Critical usability or functional failure.
- P1 — Major user experience problem.
- P2 — Moderate usability or visual inconsistency.
- P3 — Minor refinement.

Do not confuse subjective design preferences with verified usability problems.

## PHASE 3 — DESIGN DIRECTION

Before implementation, establish the design direction.

Define:

- Product design personality.
- Visual identity.
- Color strategy.
- Typography strategy.
- Spacing strategy.
- Component principles.
- Navigation principles.
- Responsive strategy.
- Interaction principles.

Explain why the selected direction fits the actual application.

Do not blindly copy a reference design.

Create a design roadmap.

Output:

- DESIGN_DIRECTION.md
- UI_UX_REDESIGN_ROADMAP.md

Wait for explicit user approval before implementing significant redesign work.

## PHASE 4 — IMPLEMENTATION

Implement only approved changes.

Work in small, controlled batches.

Recommended order:

1. Critical usability problems.
2. Navigation and information architecture.
3. Layout and responsive issues.
4. Typography and visual hierarchy.
5. Design-system consistency.
6. Component refinement.
7. Interaction states.
8. Accessibility.
9. Visual polish.

For every change:

- Identify affected files.
- Explain the reason.
- Preserve existing functionality.
- Avoid unrelated modifications.
- Reuse existing components when appropriate.
- Avoid unnecessary dependencies.

Do not implement the entire redesign in one uncontrolled operation.

## PHASE 5 — VALIDATION

After implementation, verify the result.

Test:

- Existing functionality.
- Navigation.
- Forms.
- Buttons.
- API integration.
- Data handling.
- Responsive layouts.
- Accessibility.
- Loading states.
- Error states.
- Offline behavior, when applicable.
- Browser console.
- Build and test results.

Compare the new interface against the baseline.

Check for unintended changes.

Output:

- IMPLEMENTATION_REPORT.md
- REGRESSION_AUDIT.md
- FINAL_UI_UX_AUDIT.md

Do not claim successful validation unless the relevant tests were actually performed.

## PHASE 6 — FINAL REVIEW

Provide a final report containing:

1. What changed.
2. Why it changed.
3. Which files were modified.
4. Which issues were resolved.
5. Which issues remain.
6. Test results.
7. Known limitations.
8. Potential risks.
9. Recommendations for the next phase.

Do not commit, push, or deploy without explicit authorization.

---

# 15. VISUAL QUALITY EVALUATION

Evaluate the interface using the following dimensions.

| Dimension | Evaluation |
|---|---|
| Product Identity | Does the interface have a recognizable design direction? |
| Visual Hierarchy | Can users identify important information quickly? |
| Typography | Is text readable and consistent? |
| Layout | Is content arranged logically? |
| Spacing | Is spacing consistent and purposeful? |
| Color | Are colors meaningful and accessible? |
| Components | Are components consistent and functional? |
| Navigation | Can users move through the application easily? |
| Interaction | Does every control provide clear feedback? |
| Responsive UX | Does the application work across screen sizes? |
| Accessibility | Can different users operate the application? |
| Performance | Does the interface remain responsive? |

Score each dimension from 1 to 10.

Do not inflate scores.

A high visual score cannot compensate for broken functionality.

A visually attractive application with confusing workflows is not a high-quality application.

---

# 16. DESIGN DECISION CHECKLIST

Before introducing a new design element, ask:

- Does it serve a real purpose?
- Does it improve usability?
- Does it fit the product?
- Is it consistent with the design system?
- Is it accessible?
- Does it work on mobile?
- Does it introduce unnecessary complexity?
- Does it duplicate existing information?
- Is it necessary?
- Can the same result be achieved more simply?

If the answer to these questions is unclear, investigate before implementing.

---

# 17. REFERENCE AND RESEARCH POLICY

When using external design references:

1. Identify the actual design problem first.
2. Search for relevant products and established design patterns.
3. Prefer real products with comparable user workflows.
4. Examine interaction behavior, not only screenshots.
5. Understand why the reference works.
6. Adapt principles rather than copying layouts.
7. Check accessibility and responsive behavior.
8. Validate whether the pattern fits the current application.

Do not assume that a popular design is automatically suitable.

Do not use Dribbble-style visuals as the sole reference for a functional business application.

Prefer practical product interfaces and real-world usability.

---

# 18. AI AGENT COMMUNICATION STANDARD

Communicate clearly and technically.

Do not use vague statements such as:

- "I improved the UI."
- "The design is now premium."
- "Everything is optimized."
- "The application is fully responsive."
- "All bugs are fixed."

Instead, provide verifiable information.

Example:

**Weak:**
"The dashboard has been improved."

**Correct:**
"The dashboard's repeated metric cards were consolidated into one summary section. The stock warning is now visually distinct, and the existing data source and calculation logic remain unchanged."

When uncertain, say so.

When a requirement conflicts with the existing architecture, explain the conflict.

When a design idea has no clear user benefit, challenge it rather than implementing it automatically.

---

# 19. DEFINITION OF DONE

A task is not complete merely because the code has been changed.

A task is complete only when:

- The requested scope is implemented.
- Existing functionality is preserved.
- No unapproved scope expansion occurred.
- Relevant tests have been executed.
- Important interaction states have been checked.
- Responsive behavior has been evaluated.
- Accessibility has been considered.
- No known critical regression remains.
- Documentation is updated when necessary.
- Remaining limitations are disclosed.

If any requirement cannot be verified, mark it as unverified.

---

# 20. FINAL GOVERNING PRINCIPLE

**Do not optimize the application to look like an AI-generated showcase. Optimize it to work and feel like a real, carefully designed product.**

Do not add decoration to compensate for weak information architecture.

Do not add complexity to create an impression of sophistication.

Do not remove useful elements simply because they resemble common design patterns.

Do not redesign functional workflows just to make screenshots look better.

Do not mistake minimalism for usability.

Do not mistake visual novelty for quality.

The best interface is not necessarily the most visually complicated or the most minimal.

It is the interface that helps the intended user complete the intended task with clarity, confidence, efficiency, and minimal friction.

**Every design decision must have a reason. Every interaction must work. Every change must be validated.**
