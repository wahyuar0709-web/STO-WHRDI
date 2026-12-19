# STO-WHRDI / RDI-STO — Phase 2: Counting, Aggregation & Confidentiality Validation Specification

**Objective**: Define deterministic, auditable mathematical contracts and edge-case specifications for the **3-Level Operational Dashboard** (`Level 1: Item Summary -> Level 2: Location Distribution -> Level 3: Count Details`) preserving all confirmed product decisions:
- `ALL_ZERO`
- `COMBINED_TOTAL_FIRST`
- `BOTH`
- `SYSTEM_STOCK_MUST_NOT_LEAK`

---

## 1. Authoritative Session Scope Rules (Preventing Silent Double-Counting)

By default, an operational stock-actual dashboard MUST NOT sum physical quantities across different STO dates or abandoned drafts.

| Scope Mode | Selection Behavior | When Used |
|---|---|---|
| **`latest` (Default Operational Snapshot)** | Picks **one** authoritative session for the selected warehouse (`_dash.warehouseKey`):<br>1. Active `shared` live session (if any exists), OR<br>2. Current user's active local/cloud `draft` (if any), OR<br>3. Most recent `final` session (by `updatedAt`), OR<br>4. Most recent non-aborted session.<br>If a specific `sessionStatus` or `dateExact`/`dateFrom`/`dateTo` filter is chosen by the user, narrows candidates first before picking or switches scope explicitly. | Default when opening Dashboard |
| **`single` (Selected Session)** | Displays strictly the single chosen `sessionId` (whether `final`, `draft`, or `shared` live). | User picks a specific session from the Session selector or Drill link |
| **`multi` (Historical / Multi-Session Comparison)** | Loads all matching sessions in the selected date/status range. Explicitly banners **"Mode Bandingkan Multi-Sesi (Akumulasi Lintas Sesi)"** so users know totals span multiple sessions, and tags every Level 3 record with its `sessionId` and `sessionDateLabel`. | User explicitly enables `"Gabungan Multi-Sesi"` / `"Semua Sesi"` |

### Shared Live Session Loading Contract
- `dashEnsureMatchingSessionsLoaded` MUST **include** `s.status === 'shared'` (calling `loadSession` -> `Code.gs` `shBuildAuthoritativeRows`).
- `dashReadLocalSessionsForWarehouse` MUST **also inspect** `StoLocalDB` shared snapshots (`sh_snap_<sid>_<user>`) and pending `sto_shq_<sid>_<user>` offline queues so unpushed mobile counts on this device appear immediately marked `UNSYNCED`.

---

## 2. Deterministic Physical Count State Machine (`ALL_ZERO`)

Let every row $r$ in an authoritative session have:
- `own = hasStokValue(r.stokFisik)` (i.e. `r.stokFisik !== '' && r.stokFisik !== null && r.stokFisik !== undefined && isFinite(Number(r.stokFisik)) && Number(r.stokFisik) >= 0`)
- `isFinal = (sessionStatus === 'final')`
- `walkInferredZero = (!own && isFinal && wg && g.counted)` (Walk mode confirmed missing at this bin upon finalization)
- **Live Strictness Rule**: During `draft` or `shared` sessions (`!isFinal`), `!own` MUST stay `hasValue = false, fisik = null` (`NOT_COUNTED`) even if `r.walk === true` on a sibling bin. Walk sibling inference to `0` applies ONLY upon finalization (`isFinal`) or when the operator explicitly inputs `0`.

### 2.1 Bin / Location-Batch Row Status (`locStatus`)

| Raw Condition | `hasCount` | `qty` | Operational State | Display Qty |
|---|---|---|---|---|
| `own && Number(r.stokFisik) > 0` | `true` | `Number(r.stokFisik)` | `COUNTED_WITH_QTY` | Formatted number (e.g. `25`) |
| `own && Number(r.stokFisik) === 0` | `true` | `0` | `COUNTED_ZERO` | `0` (`Terhitung 0`) |
| `walkInferredZero` (`!own && isFinal && wg && g.counted`) | `true` | `0` | `COUNTED_ZERO` (reason: `Tak ditemukan di rak`) | `0` (`Tak ditemukan`) |
| `!own && !walkInferredZero` | `false` | `null` | `NOT_COUNTED` | `–` (`Belum dihitung`) |

### 2.2 Item Summary Coverage State (`itemStatus` at Level 1)

For a Level 1 Item group $I = (normCode, normUnit)$ containing $N$ scoped bin rows ($N \ge 1$), let $C$ be the count of rows with `hasCount === true`:
- `totalFisik = C > 0 ? sum(row.qty for row where hasCount) : null`
- **Coverage Classification**:
  1. `C === 0`: **`NOT_COUNTED`** — Combined total renders as `–` (`Belum dihitung`), NEVER `0`.
  2. `0 < C < N`: **`PARTIALLY_COUNTED`** — Combined total renders `totalFisik` accompanied by explicit coverage fraction (`C/N lokasi terhitung`). Must NEVER be labeled complete or counted as zero for uncounted locations.
  3. `C === N && totalFisik === 0`: **`COUNTED_ZERO`** — All scoped locations were counted/verified and physical total is `0`.
  4. `C === N && totalFisik > 0`: **`COUNTED_WITH_QTY`** — All scoped locations counted and physical stock `> 0`.

### 2.3 Secondary Operational Modifiers (Mapped Strictly from Existing States)
- `UNSYNCED`: `session.hasLocalUnsynced === true` OR row originates from local pending `sto_shq_*` queue.
- `FINALIZED`: `sessionStatus === 'final'`.
- `LIVE_SHARED` / `LIVE_DRAFT`: `sessionStatus === 'shared'` / `'draft'`.
- `PENDING_RECOUNT` (**Unblinded Only**): `!blindMask && itemHasAny(needRecount && !recounted)`.
- `RECOUNT_VERIFIED` (**Unblinded Only**): `!blindMask && itemHasAny(needRecount && recounted) && !PENDING_RECOUNT`.

---

## 3. Grouping & Traceability Contracts

### 3.1 Level 1 — Item Summary (`COMBINED_TOTAL_FIRST`)
- **Primary Key**: `norm(Material Code) + '\u0001' + norm(Unit)`
  - Prevents silently summing incompatible UOMs (`Box` + `Pcs`).
- **Fields**: `kode`, `nama`, `spesifikasi`, `kategori`, `unit`, `totalFisik` (`null` if `NOT_COUNTED`), `itemStatus`, `totalBins`, `countedBins`, `distinctLocCount`, `distinctBatchCount`, `hasRakAdded`, `hasNewItem`, `hasUnsynced`, `lastCountedAt`, `operators[]`, `tagTokens[]`, and (strictly `null` when `blindMask === true`) `totalSistem`, `netSelisih`, `hasPendingRecount`, `recountCount`.
- **Default UI State**: All Level 1 items render **collapsed** (`expandedItems` Set is empty by default).

### 3.2 Level 2 — Location Distribution (`BOTH`)
- Expanding a Level 1 Item reveals **all scoped Location entries** sorted naturally (`numeric: true`), including:
  - Locations with positive qty (`> 0`)
  - Locations explicitly counted `0` (`COUNTED_ZERO`)
  - Uncounted scoped locations (`NOT_COUNTED`, showing `–`, never `0`)
  - Discovered extra locations (`rakAdded: true`)
- **Sub-Grouping**: Grouped by `(normLokasi)` with aggregated `locTotalFisik` (`null` if all rows at that location are `NOT_COUNTED`), `locStatus`, `locCountedRows / locTotalRows`, `batches[]` (preserving exact `Batch` rows when >1 batch exists at the same location), `tagTokens[]`, `operators[]`, `lastCountedAt`, and `flags` (`rakAdded`, `lokasiAsal`, `notFoundAtLoc`).

### 3.3 Level 3 — Physical Count Details (`BOTH` + Honest Provenance)
Clicking a Level 2 Location (or batch line inside it) reveals every individual underlying physical count record contributing to `locTotalFisik`:
1. **Shared Session (`Array.isArray(r.operators) && r.operators.length > 0`)**:
   - Emits 1 record per entry in `r.operators`: `{ source: 'shared_entry', operator: o.op, qty: Number(o.qty), ts: o.ts, tagNo: o.tagNo, note: o.note, batch: r.Batch, sessionId, sessionStatus, unsynced }`.
   - Invariant: `sum(records.qty) === locBatchRow.qty`.
2. **Solo Session with `countRecords[]` (when present) OR Scalar Row Fields**:
   - If `own === true`: Emits the exact authoritative row count record `{ source: 'solo_row', operator: r.countedBy || sessionOperator || '-', qty: Number(r.stokFisik), ts: r.countedAt || sessionUpdatedAt || '', tagNo: r.tagNo || '', note: r.calcNote || '', batch: r.Batch, sessionId, sessionStatus, unsynced }`.
   - Never splits scalar `r.stokFisik` into synthetic sub-records; if `r.calcNote` contains multi-location/addition notes (e.g. `"Rak A: 5 + Rak B: 5 = 10"`), display `calcNote` verbatim as **Catatan Hitung** alongside the authoritative record.
3. **Uncounted Bin (`hasCount === false`)**:
   - Displays explicit empty provenance message: `"Belum ada catatan hitungan fisik untuk lokasi ini."` with optional shortcut CTA **"Hitung Lokasi Ini"** (`dashStartCycleCountForSku`).
4. **Finalized Walk Missing (`walkInferredZero === true`)**:
   - Displays `{ source: 'walk_inferred_zero', operator: groupOperator || sessionOperator, qty: 0, note: 'Walk Mode selesai: tidak ditemukan secara fisik di lokasi ini' }`.

---

## 4. Validation Scenarios A – M (Expected Outcomes & Invariants)

| ID | Scenario Input | Expected Level 1 (Item Summary) | Expected Level 2 (Location Distribution) | Expected Level 3 (Count Details) |
|---|---|---|---|---|
| **A** | `MAT-01` (`Pcs`) at `R-A1`: `stokFisik = 12`, `op = budi`, `tagNo = T-101` | `totalFisik = 12 Pcs`, `status = COUNTED_WITH_QTY`, `1/1 lokasi` | `R-A1`: `12 Pcs`, `COUNTED_WITH_QTY` | 1 record: `budi · 12 Pcs · T-101 · timestamp` |
| **B** | `MAT-02` (`Pcs`) at `R-B1`: `stokFisik = 0` (explicit input) | `totalFisik = 0 Pcs`, `status = COUNTED_ZERO`, `1/1 lokasi` | `R-B1`: `0 Pcs`, `COUNTED_ZERO` | 1 record: `operator · 0 Pcs · timestamp` |
| **C** | `MAT-03` (`Pcs`) at `R-A1=10`, `R-A2=15`, `R-A3=0` (all counted) | `totalFisik = 25 Pcs`, `status = COUNTED_WITH_QTY`, `3/3 lokasi` | `R-A1: 10`, `R-A2: 15`, `R-A3: 0` (`COUNTED_ZERO`) | Clicking each location shows its own `10`, `15`, or `0` record; `10 + 15 + 0 === 25` |
| **D** | `MAT-04` (`Pcs`) in **live** `draft`/`shared` Walk Mode: `R-A1=10`, `R-A2=''` (`walk=true`) | `totalFisik = 10 Pcs`, `status = PARTIALLY_COUNTED`, `1/2 lokasi` | `R-A1: 10` (`COUNTED_WITH_QTY`), `R-A2: –` (`NOT_COUNTED`, NOT `0`!) | `R-A2` shows `"Belum ada hitungan fisik"` (never `0`) |
| **E** | `MAT-05` (`Pcs`) at `R-C1=''`, `R-C2=''` | `totalFisik = null` (renders `–`), `status = NOT_COUNTED`, `0/2 lokasi` | `R-C1: –` (`NOT_COUNTED`), `R-C2: –` (`NOT_COUNTED`) | `"Belum ada catatan hitungan fisik"` |
| **F** | `MAT-06` discovered in new rack `R-TEMP` (`rakAdded: true`, `stokFisik = 7`) alongside `R-A1 = 3` | `totalFisik = 10`, `hasRakAdded = true`, `2/2 lokasi` | `R-A1: 3`, `R-TEMP: 7` tagged `"Temuan lokasi baru"` | `R-TEMP` shows record with `rakAdded` provenance |
| **G** | Shared live `MAT-07` at `R-D1`: entries `[andi: 4 (del:false), budi: 6 (del:false), citra: 99 (del:true)]` | Loaded via `loadSession` (`status === 'shared'`); `totalFisik = 10` (`citra` ignored!) | `R-D1: 10` (`2 catatan · andi, budi`) | 2 records: `andi: 4`, `budi: 6`; `4 + 6 === 10` |
| **H** | Unsynced offline solo draft / shared queue (`hasLocalUnsynced = true`, `MAT-08 = 5`) | `totalFisik = 5`, `hasUnsynced = true` (`Belum Sinkron`) | `R-E1: 5 · Lokal (belum sinkron)` | Record tagged `Belum sinkron ke server` |
| **I** | `MAT-09` (`Pcs`) with `Batch B1` at `R-A1 = 4` AND `Batch B2` at `R-A1 = 6` + `Batch B2` at `R-A2 = 5` | Single Level 1 row `MAT-09 (Pcs)`: `totalFisik = 15`, `2 lokasi · 2 batch` | `R-A1: 10` (shows sub-lines `Batch B1: 4` & `Batch B2: 6`), `R-A2: 5` (`Batch B2`) | Clicking `R-A1` shows records separated by `B1 (4)` and `B2 (6)`; `4 + 6 + 5 === 15` |
| **J** | `MAT-10` with row1 `Unit = Box, fisik = 2` and row2 `Unit = Pcs, fisik = 5` | **Two** Level 1 groups: `MAT-10 (Box) = 2 Box` and `MAT-10 (Pcs) = 5 Pcs` (NEVER summed to `7`!) | Separate location trees per UOM group | Exact records per UOM |
| **K** | Unblinded `MAT-11`: `sistem = 100, fisik = 80` (`needRecount = true, recounted = false`) -> later `recounted = true` | Unblinded: shows `PENDING_RECOUNT`, then `RECOUNT_VERIFIED`. **Blinded**: variance & recount flags strictly hidden! | Same visibility gating | Shows `recountedBy` / `recountedAt` only when unblinded |
| **L** | Warehouse has `FIN-JAN (fisik 50)`, `FIN-FEB (fisik 45)`, `LIVE-MAR (shared, fisik 48)` | Default `latest` mode loads ONLY `LIVE-MAR` (`totalFisik = 48`), NOT `50 + 45 + 48 = 143`! Switching to `FIN-FEB` shows `45`. | Matches chosen session | Every record shows `sessionId` provenance |
| **M** | Blind Count Active (`operator` viewing `blindCount: true` draft/shared or global `blindCount` active) | `totalSistem = null`, `netSelisih = null`, `ira = null`. `zeroSistem` filter disabled. Level 1 & 2 show **only physical counts & location distribution**. | Zero system stock, variance, or projection columns/attributes in DOM | Zero `stokSistem`, `stokMaster`, `mutNet`, `Proyeksi`, or `Adjustment` exposed |

---

## 5. Blind Count Confidentiality Matrix (`SYSTEM_STOCK_MUST_NOT_LEAK`)

Let `isWarehouseBlindContext` be `true` when:
`appState.auth.role !== 'admin'` AND (`Boolean(appState.config.blindCount)` OR any loaded/known active (`draft`/`shared`) session for `_dash.warehouseKey` has `blindCount === true` OR any visible session row has `blindMask === true`).

| Surface / Channel | Rule When `isWarehouseBlindContext === true` (Operator) | Admin Override (`role === 'admin'`) | Finalized Non-Blind Historical Session (`!appState.config.blindCount && status === 'final'`) |
|---|---|---|---|
| **Code.gs `handleGetMaster`** | Redact `'Stok Inventory'` (`''`), include `hasPositiveStock: boolean` for `!includeZero` start filter | Unmasked | Unmasked |
| **Dashboard `dashLoadWarehouseLedger`** | **Do NOT fetch/store `'Stok Inventory'`, `masterQty`, `projectedQty`, or `negativeBins`** in `_dash.mutMasterRows` / `_dash.mutProjection` | Full ledger loaded | Full ledger loaded |
| **Dashboard DOM (`renderDashboard`)** | Hide IRA Hero, `Selisih`, `qtySistem`, `negativeBins`, `+IN/-OUT` ledger metrics, `diff`/`recount`/`match` tabs, `selisih`/`zeroSistem`/`unverifiedRecount` filters, & DOM `data-*`/`title`/`aria-label` | Full visibility | Full visibility |
| **Search Index (`hay`)** | Index ONLY physical identity, location, batch, tag, operator, calcNote, physical coverage status (`Terhitung`/`Belum dihitung`). Zero variance/sistem strings | Full search | Full search |
| **Stock Card Modal (`openStockCardModal`)** | Enforce `blind: true` when triggered from Dashboard during `isWarehouseBlindContext`: hide `Master ERP`, `Net Mutasi`, `Proyeksi Stok`, and replace mutation quantities with type labels | Unmasked | Unmasked |
| **Exports (Clipboard / Excel / PDF)** | Omit/mask `sistem`, `stokMaster`, `selisih`, `variancePercent`, `mutNet`, `mutIn`, `mutOut`, `mutReject` | Full export | Full export |
| **ERP Reconciliation Export (`dashExportReconcile`)** | **Blocked** with clear toast (`"Rekonsiliasi ERP tidak tersedia saat Mode Blind Count aktif"`) & button hidden/disabled for non-admin | Allowed | Allowed |
| **Browser Console (`console.*`)** | Never log row payloads, `masterQty`, `stokSistem`, or `mutProjection` | Safe error-ctx logs only | Safe error-ctx logs only |
