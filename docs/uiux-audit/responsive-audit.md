# Responsive audit — round 10

Tools: `scripts/sweep.mjs` (page overflow, clipped or squeezed controls, controls past the screen edge) and `scripts/hscroll2.mjs` (tables and chip rows that scroll sideways inside the page).

| Check | Sizes | Result |
|---|---|---|
| Layout sweep, 43 company routes | 1440, 1280, 1024, 820, 390, 375 | 258 checks, 0 faults |
| Inner sideways scroll | 1440, 1366, 1280 | 0 after fixes (Billing history, Activity log, Quotation editor were fixed) |
| Inner sideways scroll | 1024 | 1 left: Expenses period chips scroll by about 20 px |
| Phone tables | 390, 375 | stacked rows, no inner scroll |

Fixed this round: Billing history (Subtotal, VAT, Paid show from 1536 px; Date from 1280 px), Sales ledger customer width at 1024 px, Outstanding bills table from 1280 px with cards below, Activity log column caps, quotation line table width.
