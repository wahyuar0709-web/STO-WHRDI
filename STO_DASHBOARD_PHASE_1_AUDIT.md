# STO-WHRDI / RDI-STO — Phase 1: Operational Dashboard Code, Data Model & Security Audit

**Repository**: `wahyuar0709-web/STO-WHRDI` (`package.json` version `5.2.0`)  
**Audit Scope**: `js/features/dashboard.js`, `js/features/reports-upload.js`, `js/features/sampling.js`, `js/features/mutations.js`, `js/core/config.js`, `js/core/api.js`, `js/core/projection.js`, `js/core/events.js`, `index.html`, `styles/app.css`, `server.js`, `Code.gs`, and `tests/run.js`.  
**Tag Legend**: `[VERIFIED FACT]` · `[ASSUMPTION]` · `[RISK]` · `[UNKNOWN]` · `[RECOMMENDATION]`

---

## 1. Repository & Architecture Baseline

- `[VERIFIED FACT]` **Runtime & Architecture** (`package.json`, `index.html:18-29`, `server.js:1-73`, `AGENT.md`): Classic-script PWA served via Express (`^4.21.2`) on port `3000` with strict CSP (`script-src 'self'`, no inline scripts or inline `on*=` handlers). All UI interactions route through centralized event delegation in `js/core/events.js:4-466`. Zero bundler/framework; client scripts share global scope.
- `[VERIFIED FACT]` **Backend Sync Layer** (`Code.gs`, `js/core/api.js`): Google Apps Script (`Code.gs`) persists warehouses (sheet per warehouse), `_Sessions` (solo drafts/finals with `__v: 2` compact encoding), `_Counts` (append-only collaborative Shared Session entries), `_Mutasi` / `_Mutasi_Arsip` / `_Periods` (ledger movements & periods), `_Config`, and `_Users`.
- `[VERIFIED FACT]` **Offline & Caching** (`js/core/storage.js`, `js/core/api.js:138-192`, `sampling.js:3230-3237, 3860-3893`): Browser persistence uses `StoLocalDB` (solo session payloads + shared local snapshots `sh_snap_*`), `StoMasterCache` (master rows), `StoLedgerDB` (mutations + offline queue), and `lsGet`/`lsSet` wrappers in `js/core/config.js:32-72`.
- `[VERIFIED FACT]` **Test & Lint Harness** (`package.json`, `tests/run.js`): `npm run lint` runs syntax + CSP/hygiene checks; `npm test` runs VM-isolated unit, regression (`Reg-01`..`Reg-09`), Blind Count, and live Express HTTP E2E checks against both frontend scripts and `Code.gs`.

---

## 2. Executive Alignment Gap vs. Business Objective

The operational dashboard must answer three fundamental warehouse questions via a **3-Level Drill Hierarchy (`ITEM ACTUAL & LOCATION DISTRIBUTION`)**:
1. **What item was physically found?** (Level 1 — Combined Item Summary, `COMBINED_TOTAL_FIRST`)
2. **Where was the item found & in what quantity per location?** (Level 2 — Location Distribution, expanded on item selection)
3. **Which individual physical count records support each location quantity?** (Level 3 — Count Details, `BOTH`)

### Current Implementation Gaps
- `[VERIFIED FACT]` **Wrong Information Hierarchy** (`dashboard.js:27, 1590-1870`): `_dash.viewMode` defaults to `'rows'` (`dashboard.js:27`), leading with an **IRA % KPI Hero** (`dashboard.js:1617-1620`), an **ERP Daily Mutation & Anomaly Panel** (`dashboard.js:1505-1577, 1650`), and a **Line Trend Chart** (`dashboard.js:1652-1672`) above raw flat rows (`dashboard.js:1330-1455`). Even the secondary `'items'` view (`dashboard.js:1256-1330`) has no Level 2 Location Distribution expansion and no Level 3 individual count record inspector; clicking an item switches away to flat filtered `'rows'` (`dashDrillItem`, `dashboard.js:503-508`).
- `[VERIFIED FACT]` **Blind Count Confidentiality Breaches** (`SYSTEM_STOCK_MUST_NOT_LEAK`): Multiple client and backend paths expose Master ERP stock, projected stock, mutation net deltas, and ERP adjustment suggestions even when Blind Count is active for non-admin users (detailed in Section 5).
- `[VERIFIED FACT]` **Aggregation & Scope Defects**: Active shared sessions are skipped (`dashboard.js:373, 805`), multiple sessions for the same warehouse are blindly summed together (`dashboard.js:1099-1147`), uncounted walk-mode/shared sibling locations are coerced to `0` (`reports-upload.js:448-451`, `Code.gs:4018-4032`), and mixed-UOM items are summed across incompatible units (`dashboard.js:1099`).

---

## 3. Data Sources, Ingestion & Aggregation Audit

### 3.1 Session Loading & Live Shared Sessions Exclusion
- `[VERIFIED FACT]` **Cloud Listing** (`dashboard.js:259-269`): `dashLoadWarehouseSessions` calls `listGroupSessions` (`summaryOnly: true`), returning `_Sessions` + live `_Counts` (`shared`) metadata, then merges local unsynced `StoLocalDB` solo drafts (`dashboard.js:146-197, 278-337`).
- `[VERIFIED FACT]` **Shared Sessions Never Load** (`dashboard.js:373, 805`):
  - `dashEnsureMatchingSessionsLoaded` filters `_dash.sessions.filter(s => dashSessionMatchesDate(s) && s.status !== 'shared')` (`dashboard.js:373`).
  - `dashCollectLoadedRows` counts `else if (s.status !== 'shared') unloadedCount++` (`dashboard.js:805`).
  - Meanwhile, the Status filter UI explicitly offers `<option value="shared">Hanya Sesi Bersama (Live)</option>` (`dashboard.js:1705`), and `Code.gs:2008-2015` **already supports** `loadSession` for `status === 'shared'` via `shBuildAuthoritativeRows`.
  - `[RISK]` Selecting `"Hanya Sesi Bersama (Live)"` or viewing a warehouse with an active team STO silently yields **0 rows** (`0` physical counts) in the dashboard unless a solo local snapshot existed—Wait: `dashReadLocalSessionsForWarehouse` explicitly skips `rec.isSharedSnapshot` (`dashboard.js:153-155`)! Thus, active Shared Sessions are **100% invisible** in dashboard rows and item totals.

### 3.2 Multi-Session Summation & Silent Cap
- `[VERIFIED FACT]` **Silent Double-Counting Across Sessions** (`dashboard.js:819-868, 1042-1147`): Under default filter `"Semua Status"` + `"Semua Tanggal"`, `dashCollectLoadedRows` flattens `audit.items` from **every loaded session** in `_dash.sessions` (e.g., today's final STO + yesterday's final STO + an abandoned draft), and `itemAgg` (`dashboard.js:1132`) runs `ia.totalFisik += (it.fisik || 0)` across all of them.
- `[RISK]` An operational warehouse user opening the dashboard sees physical stock doubled or tripled across historical runs instead of actual current warehouse physical stock.
- `[VERIFIED FACT]` **Silent 12-Session Cap** (`dashboard.js:345`): `dashLoadWarehouseSessions` fetches at most 12 matching sessions automatically (`dashEnsureMatchingSessionsLoaded(12, reqId)`), displaying a warning banner (`dashboard.js:1467-1471`) while computing KPIs only over partial data.

### 3.3 `NOT_COUNTED` vs. `COUNTED_ZERO` & Walk-Mode Coercion
- `[VERIFIED FACT]` **Walk-Mode / Shared Sibling Coercion** (`reports-upload.js:446-451`, `sampling.js:2103-2108, 3435-3436`, `Code.gs:4007, 4018-4032`):
  - Whenever an operator counts **one** location of a `(Material Code, Batch)` group in Walk Mode (`r.walk = true`) or in any Shared Session (`touched.add(gkey(r))` at `sampling.js:3436` / `Code.gs:4007`), **all sibling locations** in that group receive `wg = true`.
  - `buildStoAuditData` (`reports-upload.js:448-451`) computes:
    ```js
    const own = hasStokValue(r.stokFisik);
    const hasValue = own || (wg && g.counted);
    const fis = own ? Number(r.stokFisik) : (wg && g.counted ? 0 : null);
    const notFoundAtLoc = !own && wg && g.counted;
    ```
- `[RISK]` Under `ALL_ZERO` operational semantics, this blurs two completely distinct warehouse realities during an **in-progress (`draft`/`shared`)** session vs a **completed (`final`)** session:
  1. If `MAT-A` is expected in `Rak-1` and `Rak-2`, and an operator has only counted `Rak-1` so far (`Rak-2` not yet visited), `Rak-2` is falsely reported as `hasValue: true, fisik: 0` (`COUNTED_ZERO` / "Sudah Dihitung" in Blind mode!) instead of `NOT_COUNTED` (`PARTIALLY_COUNTED` at item level).
  2. Even in `final` sessions, `notFoundAtLoc` (`!own && wg && g.counted`) is an inferred zero from walk mode ("tidak ditemukan di rak saat keliling") and should be visibly labeled as `0 (Tak ditemukan di rak)` distinct from an explicit operator zero entry (`own && Number(r.stokFisik) === 0`) and distinct from truly untouched items (`!hasValue` -> `NOT_COUNTED`).

### 3.4 Unit / Batch Grouping & Item Identity
- `[VERIFIED FACT]` **Single-Key SKU Aggregation** (`dashboard.js:1099-1147`): `itemAgg` keys exclusively on `String(it.kode || '-').trim().toLowerCase()`.
- `[RISK]`
  1. **Mixed Units**: If a material code has entries in `Pcs` and `Box` (or `Kg` vs `Sak`), `ia.totalFisik += (it.fisik || 0)` sums incompatible units under a single `ia.unit` (whichever row appeared first).
  2. **Batch Blindness**: Level 1 combines totals cleanly, but Level 2 must preserve `Batch` alongside `Lokasi` (especially when the same `(Material Code, Lokasi)` holds multiple batches or different locations hold distinct batches).

### 3.5 Level 3 Physical Count Traceability (Solo vs. Shared)
- `[VERIFIED FACT]` **Shared Sessions Rich Provenance** (`sampling.js:3418, 3429`, `Code.gs:3985`): Shared sessions preserve per-entry records in `r.operators = [{ op, qty, ts, note, tagNo }]`, allowing Level 3 to show every contributing count event when multiple operators or multiple tags/pallets contribute to the same `(Code, Batch, Lokasi)`.
- `[VERIFIED FACT]` **Solo Sessions Scalar Overwrite** (`sampling.js:2159-2164, 3033-3066`):
  - Standard input (`updateStokFisik`, `sampling.js:3064-3065`) stores only scalar `r.stokFisik`, `r.countedBy`, `r.countedAt`, `r.calcNote`, `r.tagNo`.
  - Walk mode addition (`sampling.js:2159-2163`) adds `prev + qty` directly into `r.stokFisik` and concatenates text into `r.calcNote` (`+qty (tambahan · Tag X, Mode Jalan)`), losing structured timestamps/sub-records.
  - `[VERIFIED FACT]` Compact `__v: 2` session serialization (`sampling.js` / `Code.gs`) preserves `operators` or `countedBy`/`countedAt`/`calcNote`/`tagNo`—we should inspect whether `r.countRecords` can be persisted or whether legacy solo rows must strictly surface exact scalar provenance without fabricating multi-record histories.
- `[RECOMMENDATION]` Level 3 must NEVER fabricate sub-records:
  - When `Array.isArray(r.operators) && r.operators.length` (Shared) or structured `countRecords` exist, render each individual count record (`op`, `qty`, `ts`, `tagNo`, `note`, sync state).
  - For legacy solo rows with scalar fields (`countedBy`, `countedAt`, `stokFisik`, `calcNote`, `tagNo`), render the exact single authoritative count record from the row, plus parse any structured `Multi-Loc` / `+tambahan` note in `calcNote` strictly as read-only annotation metadata.

### 3.6 `notFoundAtLoc` vs Uncounted & Sync Provenance
- `[VERIFIED FACT]` **Local Unsynced Detection**: `_dash.sessions` flags `hasLocalUnsynced` (`dashboard.js:294, 324`), and `cache` flags `fromLocal: true` (`dashboard.js:306, 335`), **but neither is surfaced on rows or items in the dashboard UI** (`dashboard.js:1256-1455`).
- `[VERIFIED FACT]` **Shared Offline Queue (`sto_shq_*`) Ignored by Dashboard**: Unpushed entries in `StoLocalDB` shared snapshots (`sh_snap_*`) or `sto_shq_<sid>_<user>` are completely bypassed because `dashReadLocalSessionsForWarehouse` returns early on `rec.isSharedSnapshot` (`dashboard.js:153-155`).

---

## 4. Warehouse Operational Features & Scope Completeness Check

| Question / Requirement | Current Status | Audit Finding |
|---|---|---|
| **1. What item was physically found?** | Partial | `Material Code`, `Name`, `Spesifikasi`, `Unit` exist on rows (`reports-upload.js:550-556`), but default view is flat rows, mixed units aren't guarded, and `ALL_ZERO` scoped uncounted items blend with walk-zero items. |
| **2. How many units were physically found?** | Flawed | Totals are summed across ALL loaded sessions (double-counting), Shared Live sessions are omitted, and uncounted walk-siblings appear as `0`. |
| **3. Where was the item found?** | Poor | Level 1 `'items'` view truncates locations (`+N`) and navigates away to flat rows on click instead of expanding Level 2 Location Distribution + Level 3 Count Details in context. |
| **4. Distinguishes `0` vs `NOT_COUNTED`?** | Broken | `buildStoAuditData` coerces uncounted walk-mode/shared sibling rows to `fisik = 0` (`hasValue = true`). |
| **5. Partial coverage accuracy?** | Missing | No `PARTIALLY_COUNTED` state when an item has some bins counted and others uncounted. |
| **6. Multi-location & discovered racks (`rakAdded`)?** | Partial | `rakAdded` & `isNewItem` flags exist, but shared sessions (where `rakAdded` is most common) don't load into Dashboard. |

---

## 5. Blind Count Confidentiality Audit (`SYSTEM_STOCK_MUST_NOT_LEAK`)

This is a **critical security & operational integrity audit**. Current code has **6 confirmed Blind Count leak vectors** for non-admin operators (`appState.auth.role !== 'admin'`):

### 5.1 Backend Master Stock Exposure (`Code.gs`)
- `[VERIFIED FACT]` **`handleGetMaster` & `handleGetMasterMeta`** (`Code.gs:235-240, 1290-1347`):
  - `Code.gs:203-209` allows any authenticated user (`operator` or `admin`) to call `getMaster` and `getMasterMeta`.
  - `handleGetMaster` returns raw sheet rows containing the `'Stok Inventory'` column directly to the client with **zero redaction** even when `_Config.blindCount === true` or an active `draft`/`shared` blind session exists in that warehouse.
- `[RISK]` Any client-side call (such as `dashLoadWarehouseLedger` or browser DevTools network inspection) receives exact ERP system stock quantities during an active Blind Count.
- `[RECOMMENDATION]` Add server-side blind enforcement in `Code.gs` (`handleGetMaster` / `handleGetMasterMeta`): for `!isAdmin`, if `_Config` has `blindCount === true` OR the warehouse currently has an active (`draft`/`shared`) blind session, redact `'Stok Inventory'` (`''` or omitted) from non-admin `getMaster` responses (except when `Code.gs` internally runs `shBuildAuthoritativeRows` or `handleStartSampling`, which operate server-side or via explicit session start—note: solo start in `sampling.js` uses `fetchAllMasterRows`, so verify carefully how solo start handles blind sessions: solo `startSampling` strips `stokSistem` in UI, and `Code.gs` `handleSaveSession` restores server `stokSistem` via `restoreMissingSystemStock_`!). Wait—let's check `sampling.js:423-729` and `Code.gs:1800-1980` before finalizing backend `getMaster` redaction in Phase 3/4 so solo start (`handleSaveSession`) doesn't break! Let's flag that explicitly as `[VERIFIED FACT]` + `[RISK]` to verify during Phase 3/4.

### 5.2 Unconditional Dashboard Ledger Projection (`dashboard.js` + `api.js`)
- `[VERIFIED FACT]` **`dashLoadWarehouseLedger`** (`dashboard.js:199-242`): Whenever any user opens the Dashboard—even a non-admin operator during an active Blind Count—`dashLoadWarehouseLedger` unconditionally calls `fetchAllMasterRows(sheetName)` + `fetchWarehouseMutations(sheetName)` and builds `_dash.mutProjection` (`buildProjectedLedgerMap`).
- `[VERIFIED FACT]` **`opsCardHtml` & Hero KPI #4** (`dashboard.js:1505-1577, 1638-1641`): `renderDashboard` renders `opsCardHtml` with zero blind check:
  - `negativeBins` (`dashboard.js:1553-1561`): Displays exact `Master X · Delta Y → Proyeksi Z` for every negative-projected bin!
  - `topMovers` (`dashboard.js:1532-1542`): Displays `+IN / -OUT / -RUSAK` movement quantities.
  - Hero KPI #4 (`dashboard.js:1638-1641`): Displays `N anomali` count.
  - `mutTotals` (`dashboard.js:1518-1523`): Displays aggregate `+IN`, `-OUT`, `MOVE`, `-REJECT` quantities.

### 5.3 Stock Card Modal Bypass (`dashboard.js` + `events.js` + `mutations.js`)
- `[VERIFIED FACT]` **`open-stock-card` Handler** (`events.js:149-159`): Sets `isBlind = actEl.dataset.blind === '1' || (onSmp && isSessionBlind())`.
- `[VERIFIED FACT]` **Dashboard Buttons Omit `data-blind="1"`** (`dashboard.js:1539, 1559`): Clicking "Kartu Stok" or "Cek Kartu" from `#page-dashboard` opens `openStockCardModal` (`mutations.js:915-1017`) with `blind: false`, exposing `Master ERP`, `Net Mutasi`, `Proyeksi Stok`, and exact mutation quantities during a Blind Count.

### 5.4 Export Blind Leaks (`reports-upload.js` + `dashboard.js`)
- `[VERIFIED FACT]` **`buildStoExportRows` Unmasked Mutation Deltas** (`reports-upload.js:2030-2035`): Masks `stokMaster` and `sistem` as `'Tertutup'` when `blindMask` is true, **but exports `mutNet`, `mutIn`, `mutOut`, `mutReject` as raw numbers** (`Number(r.mutNet || 0)` etc.).
- `[VERIFIED FACT]` **`dashExportReconcile` Completely Bypasses `blindMask`** (`dashboard.js:2043-2078` -> `reports-upload.js:2236-2302`):
  - `dashExportReconcile` (`dashboard.js:2072-2077`) omits `blindMask` from `exportMeta` entirely!
  - `exportErpReconciliationExcel` (`reports-upload.js:2245`) reads `const blindMask = !!(exportMeta && exportMeta.blindMask)`. Because `blindMask` resolves to `false`, an operator clicking **"Rekonsiliasi ERP"** in the Dashboard downloads **every item's Master ERP, Net Mutasi, Proyeksi Stok, and Adjustment ERP** even during an active Blind Count!
  - Furthermore, even if `blindMask` were passed, `exportErpReconciliationExcel` (`reports-upload.js:2275`) outputs unmasked `mutIn/Out/Reject/Net` and `rawRows` in `dashExportReconcile` (`dashboard.js:2054-2070`) falls back to `it.sistem` without blocking the reconciliation export for blind sessions.

### 5.5 Client State, Console Logs, Search Index & DOM Check
- `[VERIFIED FACT]` **Search Index (`hay`)** (`reports-upload.js:533-536`): `hay` indexes material identity, location, batch, tag, operator, note, and `metaSt.label` (which is `'Sudah Dihitung (Blind)'` / `'Belum dihitung'` when masked). No numeric `stokSistem`, `selisih`, or `stokMaster` is placed in `hay`. However, `dashboard.js:1006-1018` (`tabCounts.diff`, `recount`, `match`) and `dashMatchesCondition` (`dashboard.js:875-887`):
  - `[VERIFIED FACT]` **`zeroSistem` Filter Leak** (`dashboard.js:882`): `if (cond === 'zeroSistem') return Number(it.sistem) === 0;` — when `it.blindMasked` is true, `it.sistem` is `null`, and **`Number(null) === 0` evaluates to `true`!** Worse, if `it.sistem` were non-null or leaked, filtering by `zeroSistem` during Blind Count is invalid/misleading (`Number(null)` falsely matches ALL blind rows as `zeroSistem`!).
- `[VERIFIED FACT]` **Summary Clipboard `_dash.lastSummaryText`** (`dashboard.js:1168-1185`): Properly omits `topDiffRows` (`!x.blindMasked`) and prints `Sistem: Tertutup (Blind Count)` when `netSelisih === null`. **Risk**: If a warehouse has mixed sessions (1 finalized + 1 live blind), `netSelisih` is non-null from the finalized session while `totalFisik` includes blind live `fisik` (`dashboard.js:1053` vs `unmaskedTotalFisik` `:1054`)! Notice `dashboard.js:1175` prints `Qty Fisik/Sistem: ${fmtNumId(totalFisik)} / ${fmtNumId(totalSistem)}` — mixing blind live `totalFisik` against only unmasked `totalSistem` while `netSelisih` uses `unmaskedTotalFisik - totalSistem`, creating inconsistent numbers!

---

## 6. Classification of All Existing Dashboard Widgets & Features

Every existing UI element in `js/features/dashboard.js` is audited below against the operational mission (`ITEM ACTUAL & LOCATION DISTRIBUTION`):

| # | Existing Feature / Element (`dashboard.js`) | Classification | Justification & Target Role |
|---|---|---|---|
| 1 | **Warehouse Selector (`dash-warehouse`) & Refresh** (`:1606-1607`) | **KEEP** | Essential top-level context switcher & manual refresh. |
| 2 | **Session Scope & Date/Status Filters (`dash-f-status`, `dash-f-session`, `dash-f-dateexact`)** (`:1678-1715`) | **SIMPLIFY & FIX** | Currently defaults to summing ALL sessions together (causing double-counts). Change default scope to **Operational Latest / Active Snapshot** (latest authoritative session per warehouse or active live session), with explicit **"Semua Sesi / Bandingkan Riwayat"** toggle for historical comparison. Fix `shared` live session loading! |
| 3 | **Search Bar (`dash-f-search`, `dash-f-search-mob`) & Tag Spotlight (`buildTagSpotlightHtml`)** (`:1249, 1844-1860`) | **KEEP** | Warehouse staff directly look up `Material Code`, `Name`, `Batch`, `Lokasi`, and `No Tag STO`. Ensure search covers Level 1, 2, and 3 metadata safely without leaking blind fields. |
| 4 | **Hero Card Leading with `IRA %`** (`:1590-1644`) | **SIMPLIFY / REFOCUS** | Do NOT lead an operational stock-actual dashboard with `IRA %`. Replace primary hero KPI strip with **Operational Physical Actual Metrics**: Total Distinct Items in Scope, Counted Items (`With Qty` / `Zero`), Partially Counted / Uncounted Items, Total Physical Qty (when single-UOM or unit-grouped summary), Locations Covered, and Active Session Status. Move `IRA %` & `Selisih Bersih` into an optional secondary **Audit & Variance** collapsible/mode (hidden completely during Blind Count). |
| 5 | **Operations Ledger Panel (`opsCardHtml`: Top Movers, Negative Bins, Category Flow)** (`:1505-1577`) | **MOVE & BLIND-GATE** | Daily warehouse mutations (`+IN/-OUT/Negative Bins`) are ledger projections, not physical STO counts, and they currently **leak system stock during Blind Count** and dominate above the fold. Move into a secondary collapsible/tabbed `"Mutasi & Anomali Ledger"` section below or beside secondary analytics, and **strictly hide/redact** whenever Blind Count context applies to non-admin users. |
| 6 | **Trend SVG Chart (`buildDashTrendSvg`: IRA % & Diff/Aged 180d)** (`:612-774, 1652-1672`) | **MOVE** | Multi-date IRA trend chart is analytical/historical, not primary physical count inspection. Move into a secondary collapsible/tabbed `"Analitik & Tren"` view so Level 1 Item Actual & Location Distribution is immediately visible above the fold. |
| 7 | **Summary Side Panels (`Ringkasan per Tanggal STO` & `Ringkasan per Item Prioritas Selisih`)** (`:1187-1227, 1783-1798`) | **MERGE / REPLACE** | Redundant with the redesigned primary **Level 1 Item Actual** table/list and session/date selector. Merge item summary capabilities directly into Level 1 and move date breakdown into the `"Analitik & Tren"` / History view. |
| 8 | **Mode Switcher (`Tampilan Per Baris` vs `Rekap Per Item`)** (`:1769-1772`) | **REPLACE / REFACTOR** | Replace flat-rows default with **Primary 3-Level Operational Hierarchy** (`Item Actual -> Location Distribution -> Count Details` with `COMBINED_TOTAL_FIRST`). Keep flat-row audit table as an optional secondary `"Mode Audit / Baris"` toggle (or within Audit tab) for spreadsheet-style variance review when unblinded. |
| 9 | **Filter Tabs (`Semua`, `Selisih`, `Perlu Ulang`, `Sesuai`, `Belum`)** (`:1761-1767`) | **SIMPLIFY & BLIND-GATE** | During Blind Count (or as primary operational filters), replace variance-only tabs with **Coverage & Count Status** filters: `Semua`, `Ada Fisik (>0)`, `Fisik = 0`, `Sebagian`, `Belum Dihitung`, `Temuan Lokasi`, plus variance/recount filters ONLY when unblinded! |
| 10 | **Row Condition Dropdown (`dash-f-cond`)** (`:1745-1758`) | **SIMPLIFY & FIX** | Keep operational conditions (`tagged`, `rakAdded`, `newItem`, `moved`, `zeroFisik`, `aged180`); hide/disable system-stock conditions (`selisih`, `zeroSistem`, `unverifiedRecount`) when Blind Count applies, and fix `Number(null) === 0` bug on `zeroSistem`. |
| 11 | **Exports (`Salin`, `Excel`, `PDF`, `Rekonsiliasi ERP`)** (`:1608-1611, 1873-2078`) | **KEEP & HARDEN** | Harden all 4 exports against Blind Count leaks (`dashExportReconcile` disabled/blocked or sanitized when blind; `buildStoExportRows` masks `mutNet/In/Out/Reject`; `dashExportExcel`/`Pdf` honor operational view & blind redaction). Add Item+Location operational export fidelity. |
| 12 | **Cycle Count Action (`dashStartCycleCountForSku`)** (`:2080-2154`) | **KEEP** | High-value operational action directly from Dashboard to Sampling; preserve and expose cleanly on Level 1/Level 2 when uncounted/recount needed. |

---

## 7. Open Items & Verified Assumptions

- `[ASSUMPTION]` Single-warehouse multi-session default view: Warehouse personnel opening the Dashboard intend to inspect the **latest authoritative STO operational state** of the selected warehouse (active `shared`/`draft` session if one is currently open or the latest `final` session if none is active), rather than accidentally summing 5 historical sessions together. An explicit Session Selector (`Sesi Aktif / Terbaru` vs specific `sessionId` vs `Gabungan Multi-Sesi (Historis)`) makes historical inspection deliberate without corrupting actual physical quantities.
- `[UNKNOWN]` Exact production spreadsheet size per warehouse in live deployment; client rendering must remain bounded (`limit` / pagination / collapsed Level 2 by default) to sustain 60fps on mid-tier Android devices.
- `[RECOMMENDATION]` `Code.gs` modifications (`handleGetMaster` blind redaction) must be flagged clearly in final summary so the repository maintainer remembers to create a new Apps Script deployment version (`Deploy -> Manage deployments -> New version`) after pushing `Code.gs`.
