# Indeks Dokumentasi StokCek (RDI-STO)

Seluruh dokumen produk, audit, riset UI/UX, rancangan dashboard, dan arsip panduan lama disimpan di folder `docs/` agar root repositori tetap rapi.

Panduan aktif utama:
- [`PRD.md`](PRD.md) — **Living PRD** resmi StokCek (`v5.3.0`): tujuan, benchmark aplikasi serupa, RBAC, alur fitur, logika bisnis, standar UX lapangan, serta celah & prioritas perbaikan.
- [`DATA_CONTRACT.md`](DATA_CONTRACT.md) — Kamus data master Excel, skema Google Sheets, penyimpanan IndexedDB/`localStorage`, kompresi `__v: 2`, dan kontrak API `Code.gs`.
- [`USER_FLOW_WIREFRAME.md`](USER_FLOW_WIREFRAME.md) — Peta navigasi, diagram alur Operator vs Admin, wireframe ringan layar utama, dan checklist UX lapangan.
- [`UAT_CHECKLIST.md`](UAT_CHECKLIST.md) — Checklist 32 skenario uji lapangan (UAT) di HP asli beserta lembar persetujuan rilis.
- [`ROADMAP_V2.md`](ROADMAP_V2.md) — Peta jalan fitur bertahap (Fase 1–3), indikator migrasi ke TypeScript + PostgreSQL, dan status rangkaian *living docs*.
- [`../README.md`](../README.md) — Ringkasan aplikasi, alur pemakaian, dan pemasangan.
- [`../AGENT.md`](../AGENT.md) — Panduan rekayasa & aturan teknis terbaru untuk pengembangan repositori.

## Struktur Folder

| Folder | Isi |
|---|---|
| `docs/ui-ux/` | Audit UI/UX awal, riset referensi, perbandingan, arah desain, design system, dan rekomendasi final (`01_`–`06_*.md`). |
| `docs/audits/` | Dokumen penemuan proyek, inventori komponen, audit frontend, hasil uji multi-sudut pandang, dan laporan audit master. |
| `docs/dashboard/` | Rangkaian audit, validasi perhitungan, blueprint, rasionalisasi fitur, dan rencana penyempurnaan dashboard STO (`STO_DASHBOARD_*.md`). |
| `docs/archive/` | Arsip panduan agent versi lama (`agent.md` & `agents.md` dari era single-file `index.html`) — disimpan sebagai referensi historis saja, acuan aktif tetap `AGENT.md`. |
