# HexaBill production reliability audit — 2026-11-03

Owner authorization: Anandu, 2026-11-03 (production DB writes, push to `main`, deploy).
Release: `514f468f` (4 commits on top of `80acbea1`). Render deploy `dep-dbl1kn0ae00c73874b80` live 17:32 UTC;
`/api/health` on `api.hexabill.company` reports `deployVersion 514f468f`, database connected.
Vercel production build of the same push: Ready (43 s). All four tenant hosts serve `assets/index-Bmslbimq.js` (frontend source unchanged).

## 1. Profit (PROFIT-1/2) — fixed and deployed

Root cause: every profit figure used `GrandTotal` (VAT included) as revenue. `ProfitService.cs` documented it as the
"single definition". Output VAT was therefore reported as profit.

Live reconstruction, FrozenHub 1, 2026-11-03, before invoice 7043 (the dashboard screenshot):

| | AED |
|---|---|
| Sales incl. VAT (15 bills) | 16,598.00 |
| Output VAT | 790.55 |
| COGS | 15,035.80 |
| Old dashboard (GrandTotal − COGS) | **1,562.20** (exact match to the screenshot) |
| New rule (GrandTotal − VAT − COGS) | **771.65** |

Full day, after the cost backfill (SQL on live data, same rule as the deployed code):

| Tenant | Sales incl. VAT | VAT | COGS (saved cost) | Gross profit |
|---|---|---|---|---|
| FrozenHub 1 (20) | 17,119.00 | 815.35 | 15,475.80 | 827.85 |
| Gulf Harvest (22) | 5,622.95 | 267.75 | 5,019.00 | 336.20 |
| FrozenHub 2 (23) | 1,281.00 | 61.00 | 1,139.00 | 81.00 |

No returns or expenses were recorded on 2026-11-03 in these tenants.

- Zero-cost lines: none in November revenue. Unit mismatch (CRTN/KG): none; every product has conversion 1.
- Zero-margin lines are real sales at cost to GULF HARVEST (7030, 7041, 7042), FROZEN MAGIC (7031), CASH BILL LATHEEF (7029).
- The client's "~1,200" is not supported by the purchase costs in the system. The owner should check the day's purchase unit costs.
- Code: `Modules/Reports/ProfitMath.cs` (one rule), used by the dashboard summary, P&L, daily, product, branch and route profit.
- Test: `ProfitExcludesOutputVatTests` 3/3. On the old code it fails with `Actual 1562.20` (control).

## 2. Cost at time of sale (PROFIT-3) — production data

- `Tenants.FeaturesJson` for 20, 22, 23 = `["sale_cost_snapshots","purchase_cost_snapshots"]` (was empty). New sales store
  the cost at the moment of sale; a later purchase price no longer rewrites past profit.
- Backfill: 120 November sale lines (tenant 20: 86/86, 22: 17/18, 23: 17/17) received the cost of the latest purchase on
  or before the sale day (excl. VAT, per base unit). The one uncaptured Gulf Harvest line has no cost evidence (0.00 revenue)
  and stays an estimate.

## 3. A4 invoice (PDF-1/2/3) — fixed and deployed

Root cause: commit `7383780d` (2026-11-03 morning) set FrozenHub A4 item text to 7pt and put Bank Details as a column
inside the signature row. Invoice 7028 (09:00) printed before it went live; 7043 (18:28) after.

- Item description 10.5pt, numbers 10pt, 5pt vertical padding; text never shrinks with item count; the empty frame filler
  shrinks to 0 at 10 items.
- Bank Details: one block below the whole signature row, above the customer balance footer.
- Regular weight (as 7028 printed). The bundled Noto Sans Arabic has no SemiBold, so SemiBold printed digits in Bold
  beside SemiBold letters ("LEG **18**KG"); seen on the first render and removed.
- Tests: print suites 49/49 including `A4_FooterOrder_SignaturesThenBankThenCustomerBalance` (5/10/20 items) and
  `A4_TenItems_FitOnOnePage_WithTheWholeFooter_AtFullSize`.
- Rendered PNGs (live line data of 7028 and 7043, test-fixture IBAN): `evidence/2026-11-03-fh1-7028-A4.png`,
  `evidence/2026-11-03-fh1-7043-A4.png`, `evidence/2026-11-03-fh1-A4-10-items.png`. 10 items fit on one page; 20 items
  put the signature/bank/balance group whole on page 2.

## 4. Payments (PAY-1..4)

- Since 2026-11-01: 0 duplicate payments; every live sale's `PaidAmount` equals its cleared payments; statuses consistent.
- Create already returns its response before commit, with idempotency and lost-response reconciliation (live since `bce5c926`).
- Fixed: payment edit re-read the payment after COMMIT; a failing read turned a saved edit into an error. It now returns the saved values.
- Fixed: the cached customer balance subtracted payments on Starplus invoices from live sales. STICK MAGIC showed
  −617.00 while owing 585.00 live. Code excludes historical-invoice payments; test
  `HistoricalInvoicePayment_DoesNotReduceLiveCustomerBalance`.
- Production data: 6 fully paid Starplus invoices (6715, 6955, 6960, 6974, 6989, 6991) set to `Paid`; balances of the
  5 affected customers recomputed (137 → 1,078.00, 139 → 3,506.00, 140 → 585.00, 143 → 1,087.00, 147 → 487.00).

## 5. Catalog and suppliers (CAT-1/2)

- Purchases now link to the supplier record (created on first use). Production: 26/26 purchases linked (20: 18, 22: 2, 23: 6).
- FrozenHub 2: 5 products copied from FrozenHub 1 with stock, cost and price 0 (ids 1038–1042). Not copied: 748 CHICKEN LEG
  BONELESS (same SKU as FH2 402) and 759 SHEEF FEET JUNE GOLD (FH2 769 is the same item).

## 6. Gates

- Backend full suite (SQLite/in-memory): 2,208 passed, 0 failed, 115 skipped (PostgreSQL-only).
- Backend full suite on fresh PostgreSQL 18: 2,321 passed, 2 failed, 1 skipped.
  - `ReturnBalancePostgreSqlTests.Ledger_NetsApprovedReturns…(Approved, 15.75, 0, -5)` also fails on unmodified `80acbea1` (pre-existing).
  - `FrozenHubHeaderReproTests…(720x279, 1 item, A5)` passes 128/128 when its class is run alone twice (load-related flake).
- Frontend: source unchanged; Vercel production build of `514f468f` Ready.
- Render logs since the deploy: 0 error-level entries, 0 5xx, 0 `fail:` lines. The only exceptions are the rejected verification tokens below.

## 7. Not verified / open

- Authenticated live API calls (dashboard JSON, live PDF download, ledger, payment edit) were NOT made: the JWT secret
  pasted in chat does not match the one on Render (86 vs 88 characters, different hash), so a verification token was
  rejected (IDX10517). The live numbers above come from SQL on the live database using the deployed rule. Owner check:
  open FrozenHub 1 dashboard for 03-11-2026 → PROFIT TODAY should read 827.85; reprint 7043 → 10.5pt rows, bank below signatures.
- No live test payment was placed (no test transactions in live tenants).
- Cached balances not recomputed: Zayoga (28 customers) and FrozenHub 1 customers 136, 138, 142, 145–150, 154 hold
  imported/cut-over balances that are not in the Sales table; recomputing would erase them. The ledger page already uses the
  server's canonical outstanding. Needs an owner decision on what "Balance" should mean for migrated customers.
- Purchase edit keeps the original line cost for the same product/unit (`PurchaseCostBasis.Capture` with previous lines), so
  correcting a wrong purchase price through Edit Purchase is ignored. Existing behaviour; needs an owner decision.
- Creating a brand-new product from the purchase form is not supported (purchases need an existing product). Not built.
- UI tablet/mobile pass for all 8 tabs: not run in this release.
- Secrets in chat: DB password, Groq key, R2 keys, edge proxy secret and the Render API key were pasted into the
  conversation. Rotation recommended (owner action).

## 8. Follow-up: "payments not working" (client voice note 2026-11-03 evening) — release `2f98ec36`

Live evidence (Render logs + DB, user 34 = Vahid, owner of FrozenHub 1):
- 2026-11-02 13:37–13:54 UTC: 14 attempts to record Khan Darbar's historical payments (1,485 and 1,465) were all refused
  (`POST /api/payments` 400). Cause: the historical-invoice payment check (fixed in `980fe851`, live 2026-11-03 morning).
  The same payments saved on 2026-11-03 (#1509, #1517). This is the "two days of delayed payments".
- 2026-11-03: all 25 payments sent were saved (201 and present in the DB). Edit #1520 saved (200); edit of #1525 was refused
  because #1525 had already been voided. No delete calls. 0 server errors on payment endpoints.
- Frontend defects that made saves look failed, for every customer:
  1. Every GET was cached 30 s and writes never cleared it: right after a save/edit/void the ledger, invoice status and
     balance reloaded as the pre-payment values.
  2. Pending entries for payments saved hours earlier (#1523 at 07:31 UTC, #1511 at 03:32 UTC) stayed in a tablet tab and
     were re-sent at 14:19 and 14:33 (the server correctly replayed the old payment, no duplicate). While such an entry
     exists, a different payment for that customer was refused ("Retry the previous payment before recording a different payment").
- Fix (`2f98ec36`): successful writes clear the client cache; payment/customer/sales/historical/purchase/ledger reads are
  never cached; a different payment first settles the pending one with the server (saved → cleared, not saved → released,
  unclear → wait). Tests `paymentFreshness` 7/7; `npm test` 393/393; `vite build` OK.
- Owner action: on each tablet/phone, close and reopen the HexaBill tab (or pull to refresh) once, so the new code loads.

---

# 2026-11-16 - Payment receipt safety, instant payment sync and tablet ledger reliability
Owner authorization: explicit production override for read-only diagnosis, code changes, tests, commit/push and auto-deploy.
Live database inspected read-only: Render PostgreSQL `dpg-d68jhpk9c44c73ft047g-a` (Singapore), database `hexabill`.

## 1. Live evidence collected

Queries run with `psql` against the live database (no writes):

- `ErrorLogs` newest 30 rows: no payment/receipt `5xx`. The visible receipt failure is a handled `400`, so it is not written to `ErrorLogs`. The failure text is produced by `PaymentReceiptService.GenerateBatchReceiptAsync` count validation:
  `"One or more payments not found or do not belong to your tenant."`
- Customer `143` (ABAYAN MANDI REST & KITCHEN, tenant 20) has 10 modern `Payments` rows (IDs 1515-1882) and 20 historical `LegacyPayments` rows (IDs 1996-2015, Starplus).
- `PaymentReceipts` already has rows 21-23 (`REC-2026-0007/8/9`) created 2026-11-16 04:19 UTC for payments 1817, 1833, 1882. There is no receipt for 1718 (Starplus invoice 2898, `SaleId` null).
- 2015 and 1817 etc. are different namespaces. `Payments` and `LegacyPayments` both start at low IDs, so a legacy row can also collide with a modern payment ID.
- `LegacyPaymentReceipts` has 40 headers and `LegacyPaymentReceiptPayments` 172 links. Customer 143 has 17 original Starplus receipt headers covering its historical payments, so legacy receipts can be reproduced from source data without inventing numbers.
- `LegacyInvoices` carries `LegacyIssuer` and `SourceLegalTaxId`, so a Starplus header (name + TRN) can be printed from preserved provenance.

## 2. Root causes

### P0-R1 — Receipt batch error (live screenshot)

`CustomerLedgerPage.jsx` builds `customerPayments` by appending `legacyPayments` to modern payments and keeps the raw legacy ID:

```js
id: p.id,            // LegacyPayments.Id, not Payments.Id
isLegacy: true
```

`canReceivePaymentReceipt` did not reject legacy rows, so they were selectable for the modern receipt batch. The server then counts only `Payments` rows and throws the all-or-nothing 400. If a legacy ID collides with a modern payment ID, the server could even attach the wrong payment to the receipt. This must be fixed in both layers.

Files:
- `frontend/hexabill-ui/src/utils/receiptEligibility.js`
- `frontend/hexabill-ui/src/features/customers/CustomerLedgerPage.jsx`
- `backend/HexaBill.Api/Modules/Payments/PaymentReceiptService.cs`
- `backend/HexaBill.Api/Modules/Payments/PaymentsController.cs`

### P0-R2 — Tablet portrait/landscape ledger trap

`/ledger` is in both `isViewportShellRoute` and `isBoundedListRoute` in `Layout.jsx`. The page then nests another `overflow-hidden` flex column and table-level `overflow-y-auto`. At 1024x600 the sticky customer header, filters, tabs and shell leave only a one-row slit. The Bills tab hides the Edit button below `lg`; the kebab menu is clipped by the same overflow. The sticky `<tfoot>` floats over rows, and the action column's `sticky right-0` overlaps the amount column.

Files:
- `frontend/hexabill-ui/src/components/Layout.jsx`
- `frontend/hexabill-ui/src/features/customers/CustomerLedgerPage.jsx`

### P0-R3 — Payment status waits for a full ledger reload

`executePaymentApi` shows the success toast, then awaits `customersAPI.recalculateBalance`, `loadCustomerData`, a customer read and a 2-second delayed reload before the row state can change. The modern payment response already returns the updated invoice and customer, but the page does not apply them to `customerInvoices`, `outstandingInvoices`, `selectedCustomer` or `customerSummary`. There is no optimistic patch, so the red badge can survive until the network round trips finish or fail.

Files:
- `backend/HexaBill.Api/Modules/Payments/PaymentService.cs`
- `frontend/hexabill-ui/src/features/customers/CustomerLedgerPage.jsx`
- `frontend/hexabill-ui/src/components/PaymentModal.jsx` (consumers)

## 3. Fix order

1. **P0-R1 Receipt safety** — legacy rows are never sent to the modern batch; add a Starplus legacy receipt endpoint (original legacy receipt number, issuer name/TRN, grouped historical bills) and label the row action; improve the batch rejection message so a mixed selection is self-explaining.
2. **P0-R3 Instant payment sync** — return `updatedInvoices` from create/allocate, patch local rows and header balance immediately, then silently refetch. Add a one-tap `Print receipt` action to the success offer.
3. **P0-R2 Tablet ledger** — make `/ledger` a natural document-scroll page, remove table `max-h`/inner scroll, unstick the footer, always show a labelled Edit action at `md+` and in the kebab, give rows 58px touch height, and offset the fixed selection bar.
4. **P1 Profit/VAT reconciliation** — unify gross/net profit and 5% net-profit VAT; backfill same-day cost snapshots; remove expense VAT columns.
5. **P1 Print/logo** — thinner FrozenHub mark, 10.5pt table text, bank details below signatures.
6. **P1 Search/pickers** — multi-word token search and touch-safe scrollable dropdowns.

## 4. Acceptance evidence required per phase

- Targeted backend tests and full `dotnet test` when the phase is complete.
- `npm run build` (zero errors) and targeted frontend tests.
- Browser screenshots at 1440x900, 1024x600, 768x1024 and 390x844 for the ledger fix.
- Live DB read-only checks for the specific tenant after deploy (no cross-tenant data, no changed ledger totals).
- Every skipped test reported as NOT TESTED, never PASS.

## 5. Security note (must be handled by the owner)

Production credentials were pasted into chat: database password, JWT signing secret, R2 access/secret keys and the Groq API key. They are now outside the secret store. Rotate all of them after the current diagnostic work, then update Render/Vercel environment values. Do not commit them or place them in prompts, logs, screenshots or frontend code. The repo does not contain these values and this audit does not repeat them.

## 6. Execution result — 2026-11-16

### PASS — receipt selection and Starplus history

- Modern receipt batch no longer accepts Starplus legacy rows: `canReceivePaymentReceipt` rejects them, the Payments tab labels them `Starplus legacy`, disables their batch checkbox, and exposes a per-row `Starplus Receipt` action.
- New read-only backend path `GenerateLegacyReceiptAsync` reads `LegacyPayments` + `LegacyPaymentReceipts`, keeps the original receipt number, groups every bill in that receipt, and uses the preserved `LegacyIssuer` / `SourceLegalTaxId` as the printed header. It never creates a modern `PaymentReceipts` row or posts money.
- A mixed modern/legacy batch now returns an actionable Starplus message instead of the misleading "not found".
- Evidence: `PaymentReceiptTests` + `PaymentAllocationTests` 52/52 pass, including new legacy grouping, tenant scoping, legacy rejection, and `UpdatedInvoices` tests.
- Evidence: `receiptEligibility` 16/16 and `paymentInvoiceSync` 4/4 frontend tests pass.

### PASS — instant payment row/header sync

- `POST /api/payments` and `/api/payments/allocate` now return `updatedInvoices` with the committed paid/outstanding/status values.
- `CustomerLedgerPage` applies that snapshot immediately after the success response and before any recalculation/refetch: bill row status, paid amount, balance, outstanding list, selected customer balance and customer summary. A failed background refresh can no longer delay the red → green/amber change or show a false payment error.
- The post-payment receipt offer now exposes a one-tap `Print receipt` action.
- One committed-payment event (`paymentEventBus`) now carries `payment`, `updatedInvoices` and `customer` to every mounted screen. Customer Ledger, Sales Ledger, Billing History, Pending Bills and Payments update their own rows in the same frame; their existing refetch is a quiet reconciliation behind the already-rendered state.
- The success toast now names the result (`Bill 7172 is now Paid` / `N bills updated`) and the receipt toast offers `Print receipt` immediately.

### PASS — tablet ledger layout

- `/ledger` is no longer a bounded viewport shell; the shell main area is the scroll owner.
- Inner table scroll traps and sticky table footers were removed from Bills, Pending, Payments and Ledger.
- Edit is a labelled button on every bill row at `md+` and is also the first item in the row kebab; View and Print/PDF are in the kebab on narrow tablets.
- The tablet bottom nav is hidden at `md+`; the fixed combined-receipt bar is offset to the right of the sidebar instead of covering it.
- Short landscape (≤720 px high) hides the quick date chips and trims table targets to 38 px so 8+ rows remain visible.

Visual QA against the Vite build with mocked tenant data (no production writes):

| Viewport | Result |
|---|---|
| 768×1024 | 20 rows available; 0 horizontal document overflow; first row 59 px; 40 Edit affordances; kebab `Edit Bill` visible |
| 1024×600 | 8 bill rows in the viewport; 0 horizontal overflow; no bottom-nav overlay; action column fully visible |
| 1440×900 | Payments tab shows modern `Receipt` rows, `Starplus legacy` rows with their own action, `Select all shown`, and the combined receipt bar |

Screenshots: `frontend/hexabill-ui/ui-audit/ledger-fix-20261116/` (not committed).

### Test and build evidence

- `dotnet test tests\HexaBill.Tests`: **2279 passed / 0 failed / 115 skipped** (skips are PostgreSQL-only and are NOT TESTED as passes).
- `npm test`: **470 passed / 0 failed**.
- `npm run build`: exit 0.
- `dotnet build backend\HexaBill.Api`: exit 0 (existing warnings only).
- NOT TESTED: PostgreSQL-only suites (no disposable PG run in this pass); a real browser login against production; real payment POST and PDF download against production data.

### PASS — live deployment verification

- Render deploy `dep-dbt8qqei0phs73f1e1pg` reached **live** for commit `15039db1ba579a9f406be49443ae28c8f048d53a`.
- `https://hexabill.onrender.com/health` reports `deployVersion 15039db1ba579a9f406be49443ae28c8f048d53a`, database connected.
- Vercel production deployment `hexabill-l0lvg4ix6` is aliased to `https://*.hexabill.company`; `https://frozenhub.hexabill.company` serves asset `index-CSanMyfu.js` and the ledger chunk contains `Starplus Receipt` and `Generate Combined Receipt`.
- Unauthenticated probes to the new legacy preview/PDF and modern batch routes return `401`, not `404` (routes are present and still require authorization).
- Live `ErrorLogs` since the deploy: 0 rows. No new `PaymentReceipts` rows were created by this audit; the existing three remain unchanged.
- `README`/security note above still stands: rotate the credentials that were pasted into chat.

## 7. Tablet width, labels and expense VAT — 2026-11-16 follow-up

- Bill table is now `table-fixed` with percentage columns, short dates (`16 Nov`), plain `Paid` / `Partial` / `Unpaid` labels and a compact `H` historical marker. At 752×1254 the measured table width was 724 px, table overflow 0 and document overflow 0.
- Payments tab uses a compact table at every width; the receipt/edit/void actions remain visible and Starplus rows print from their own button. No horizontal scroll at 500 or 752 px.
- The global top bar is no longer fixed; it scrolls away with the page so the customer header gets the space. The page's duplicate title bar stays hidden once a customer is selected.
- Short-landscape (≤720 px high) still hides quick date chips and keeps 8+ rows at 1024×600.
- Expenses page now shows VAT columns when **any loaded row has VAT**, even if the summary object is stale or partial. This fixes the “Gulf has expenses but no VAT columns” symptom without inventing VAT.
- Live read-only VAT data check: all tenants are `SalesBased` (not profit-only). Gulf Harvest (22) has 5 approved expenses with AED 18.33 claimable VAT and 13 purchases with AED 2,995.11 input VAT; Zayogya (6) has 25 expenses with claimable VAT and 29 purchases with AED 8,040.12 input VAT. The statutory VAT return already includes these in Box 9b/12; a zero on screen must be investigated as a period/filter issue, not by changing the VAT formula.
- Ledger statement is now a Tally-style table at every width: **Date, Particulars, Debit, Credit, Balance, Action**. At 500 px: 18 rows, 59 px row height, 476 px table, **0 horizontal overflow**, headers measured as `Date / Particulars / Debit / Credit / Balance / Action`. At 752 px: 18 rows, 56 px, 0 overflow. Totals row shows total debit, total credit and closing balance.
- Payments tab is also one compact table at every width (Date, Mode, Amount, Invoice, Action), not large cards. At 500 px: 6 rows, 0 overflow, all action buttons end at 479 px inside the 500 px viewport; at 752 px all rows are 56 px and actions end at 730 px.
- **VAT basis applied at owner direction:** tenants 20 (FrozenHub 1), 22 (Gulf Harvest) and 23 (FrozenHub 2) are now `ProfitBased`; tenant 6 (Zayogya) and tenant 8 (Test) remain `SalesBased`. Each change has an `AuditLogs` row (`VAT Calculation Basis Changed`, OldValues `SalesBased`, NewValues `ProfitBased`). The profit view is additive; standard Form 201 boxes, output/input VAT and expense input VAT remain unchanged.
- Live tenant basis after change: 6 SalesBased, 8 SalesBased, 20 ProfitBased, 22 ProfitBased, 23 ProfitBased. Zayogya behavior is unchanged.
- Pending tab actions are now Pay, Edit and one kebab (View/PDF); Balance is a plain number and does not wrap behind buttons. At 500 px the shell top bar is hidden when a customer is open, the customer name is fully visible (`data-keep-mobile`), and body focus is set; 0 horizontal overflow.
- VAT Return page header is compact; the phone layout uses one section `<select>` instead of a horizontally scrolling tab strip; tablet/desktop use rounded wrapping pills. The period helper text is one line. Tests updated to assert the pill/select contract.
- NOT TESTED: a real production VAT screen for a named period and a real tablet browser login. The live tenant basis data is verified; the UI screenshot is from mocked rows.
