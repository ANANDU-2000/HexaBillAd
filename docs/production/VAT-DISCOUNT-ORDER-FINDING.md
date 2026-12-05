# VAT and invoice-level discount order — finding (T4, 2026-12-05)

Status: **OPEN — accountant decision required.** No calculation has been changed. No production query has been run.

## What the code does today
In `backend/HexaBill.Api/Modules/Sales/SaleService.cs` (create path, about lines 887-963):

1. VAT is calculated per line on `UnitPrice x Qty`, rounded to 2 decimals (away from zero).
2. The invoice-level `Discount` is subtracted afterwards: `GrandTotal = Subtotal + VatTotal - Discount + RoundOff`.

So VAT is charged on the amount **before** the discount.

| One line 10 x 10, header discount 10, VAT 5% | VAT | Grand total |
|---|---|---|
| Current code | 5.00 | 95.00 |
| Discount reduces the taxable amount | 4.50 | 94.50 |

The update path (`UpdateSaleAsync`) and the override path (`CreateSaleWithOverrideAsync`) use the same order. The override path rounds line VAT with .NET's default (banker's) rounding instead of away-from-zero.

## Why it matters
- Customers with header discounts are charged slightly more VAT than the discounted price supports. The VAT return reports that higher output VAT.
- Structured e-invoicing (PINT-AE / UBL, planned milestone EINV) computes tax on the amount after allowances. Invoices built this way would fail validation.

## Related, same gate
- `backend/HexaBill.Api/Modules/Returns/ReturnService.cs:194` uses a fixed 5% VAT on sale returns instead of the rate stored on the original sale line. It gives the same result for standard 5% invoices. It differs for zero-rated or out-of-scope (zero-invoice) lines.

## Tests
`tests/HexaBill.Tests/billing/VatHeaderDiscountOrderTests.cs`:
- `CurrentBehaviour_HeaderDiscountIsAppliedAfterVat` — passes and pins today's numbers, so nothing changes silently.
- `ExpectedAfterAccountantSignOff_HeaderDiscountReducesTheTaxableAmount` — **skipped on purpose** as an accountant gate. Report it as NOT TESTED, never as a pass.

## Size of the impact (query prepared, NOT run)
The query below is read-only and returns per-tenant totals only, no customer rows. Running it against production needs the owner's approval first.

```sql
BEGIN TRANSACTION READ ONLY;
SELECT "TenantId",
       count(*)                                   AS invoices_with_header_discount,
       sum("Discount")                            AS total_header_discount,
       round(sum(CASE WHEN "Subtotal" > 0
                      THEN "Discount" * "VatTotal" / "Subtotal" ELSE 0 END), 2) AS approx_vat_charged_on_discount,
       min("InvoiceDate")                         AS first_invoice,
       max("InvoiceDate")                         AS last_invoice
FROM "Sales"
WHERE "IsDeleted" = false AND "Discount" > 0 AND "VatTotal" > 0
GROUP BY "TenantId"
ORDER BY "TenantId";
ROLLBACK;
```

## Decisions needed (owner + accountant)
1. Confirm the rule: does a header discount reduce the taxable amount for these tenants' supplies?
2. If yes, from what date does the corrected calculation apply? Historical invoices stay unchanged; any correction goes through the existing credit-note or amend path, never an in-place edit.
3. Whether already-filed VAT periods need a voluntary disclosure. This is the accountant's call; HexaBill makes no regulatory claim here.
