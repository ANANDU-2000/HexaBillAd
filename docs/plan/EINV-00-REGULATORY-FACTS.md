# EINV-00 — UAE e-invoicing: verified regulatory facts (checked 2026-12-05)

Purpose: the facts HexaBill's e-invoicing work (EINV-01..05) may rely on, each tied to an official MoF/FTA source. This is an engineering reference, not tax advice. The owner's accountant confirms anything that changes a client's obligations. Re-check before go-live, because these decisions have been amended several times.

## Sources read (official)
| Source | What was read |
|---|---|
| Ministerial Decision (MD) No. 244 of 2025, consolidated with MD No. 66 of 2026 ([FTA PDF](https://tax.gov.ae/Datafolder/Files/Pdf/2026/legislation/Ministerial%20Decision%20No.%20244%20of%202025%20on%20The%20Implementation%20of%20the%20Electronic%20Invoicing%20System%20-%20publishing%20-%2007%202026.pdf)) | Full text (3 pages). Non-official translation published by MoF. |
| MD No. 243 of 2025 on the Electronic Invoicing System ([MoF PDF](https://mof.gov.ae/wp-content/uploads/2025/09/Ministerial-Decision-no.-243-of-2025-on-the-Electronic-Invoicing-System.pdf)) | Scope and exclusions (Articles 3-4). |
| MD No. 197 of 2026 amending MD 243 ([MoF PDF](https://mof.gov.ae/wp-content/uploads/2026/10/Ministerial-Decision-No.-197-of-2026-%E2%80%93-Amending-Certain-Provisions-of-Ministerial-Decision-No.-243-of-2025-on-the-Electronic-Invoicing-System_En.pdf)) | Full text. In force 1 October 2026. |
| UAE Electronic Invoicing Guidelines V2.1, 25 November 2026 ([MoF PDF](https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf)) | Highlights, participant identifier, definitions. |
| MoF news, 30 October 2026: updated administrative penalties ([MoF](https://mof.gov.ae/en/news/mof-announces-updated-administrative-penalties-related-to-the-uae-einvoicing-system-to-enhance-clarity-and-support-business-compliance/)) | Press release only, not the decision text. |
| MoF register "eInvoicing Accredited Service Providers (ASPs)" ([MoF](https://mof.gov.ae/en/about-us/initiatives/einvoicing/pre-approved-einvoicing-service-providers/)) | Rows 1-53 read word for word. The rest of the page was cut off when read. |

## Verified facts
1. **Who is in scope:** any Person conducting Business in the UAE, for every Business Transaction, unless the Person or the transaction is excluded (MD 243 Art. 3). The Guidelines V2.1 say this applies **"regardless of their VAT registration status"**.
2. **Business-to-consumer sales are out of scope for now.** A sale to a natural person not carrying on business is excluded. A business that sells *only* to consumers is not subject to the system until the Minister decides otherwise (MD 244 Art. 5(2)).
3. **Deadlines** (MD 244 Art. 5, as amended by MD 66 of 2026):

   | Category | Appoint an ASP by | Live on the system by |
   |---|---|---|
   | Revenue ≥ AED 50,000,000 | 30 October 2026 | 1 January 2027 |
   | Revenue < AED 50,000,000 | **31 March 2027** | **1 July 2027** |
   | Government entity | 31 March 2027 | 1 October 2027 |

   Voluntary use and the pilot programme both started on 1 July 2026 (MD 244 Arts. 3-4). Voluntary users are not subject to the penalty decisions (MD 243 Art. 4(3)).
4. **How "Revenue" is measured:** gross income in the most recent Accounting Period, based on the financial statements (or other evidence the FTA accepts) (MD 244 Art. 1).
5. **Excluded transactions** (MD 243 Art. 4 as replaced by MD 197): sovereign government activity; airline passenger tickets and their ancillaries; air cargo with an Airway Bill (for 24 months); financial services that are VAT-exempt or zero-rated under Art. 42 of the VAT Executive Regulation; transactions between members of the same **VAT Tax Group** (for 24 months from 1 January 2027).
6. **Timing:** an electronic invoice or credit note must be issued and transmitted through the system **within 14 Business Days** of the transaction date (MD 243 Art. 6(5) as replaced by MD 197).
7. **Credit notes are in scope.** "Electronic Credit Notes" follow the same rules as invoices.
8. **Retention:** e-invoices, credit notes and their data are kept for the period set by the Tax Procedures Law and must be producible to the FTA on request (MD 243 Art. 11 as replaced).
9. **Identifier:**
   - The Peppol participant ID is `0235` + the 10-digit **TIN**.
   - The TIN is the first 10 digits of the business's own 15-digit TRN, for any tax type. Inside a Tax Group, it is the member's own TRN, not the group representative's.
   - A business in scope with no tax registration must register with the FTA to get a TIN (Guidelines V2.1 §2).
10. **Format and network:** Peppol network with the UAE PINT-AE specification for invoices and credit notes (Guidelines V2.1). The XML rules come from the current PINT-AE release, which still has to be fetched for EINV-03.
11. **Penalties:**
    - Cabinet Decision No. 106 of 2025 has been **replaced**.
    - MoF (30 Oct 2026): AED 5,000 for the first violation of the implementation obligations, then AED 5,000 per month (or part of a month) while it continues. The total is capped at **AED 50,000 in any 12 consecutive months**.
    - The penalty for failing to notify the FTA of a system failure was removed. Only one penalty applies when the same person is both issuer and recipient for the same violation.
    - The **number and effective date of the replacing Cabinet Decision, and its full schedule (including any per-invoice penalty), are NOT confirmed.** Read the decision text before quoting amounts to clients.
12. **ASP register:**
    - The MoF page is titled "eInvoicing Accredited Service Providers (ASPs)" and cites accreditation under MD No. 168 of 2026. It is a single list; there is no separate "pre-approved" category.
    - Found word for word in rows 1-53: Dariba Technologies LLC (row 19), Defmacro Software DMCC (ClearTax) (21), Flick Network L.L.C (29), InvoiceNow biz – F.Z.C (42).
    - The total (about 91 rows) and the entries for Zoho, Wafeq and Tally come from a truncated read: **not verified**.

## Corrections to the pasted client notes
| Pasted claim | Official position |
|---|---|
| "Any VAT-registered entity (has a TRN) needs e-invoicing" | Too narrow. Scope is any business **regardless of VAT registration**; businesses without a tax registration must get a TIN. Consumer-only sales are excluded for now. |
| "~83" / "~61" accredited providers | Outdated or unverified. Use the live MoF register (about 91 rows when read, count not fully verified). |
| "Cabinet Decision No. 106 of 2025: AED 5,000, recurring up to AED 50,000" | No. 106 is replaced. The AED 50,000 cap in 12 months comes from the replacing decision (number not yet confirmed). |
| "Daribatech MoF ASP #158550", "InvoiceNow Biz MoF ASP #184465" | The register lists the companies, but these numbers were not seen on it. Do not quote them. |
| Deadlines 31 Mar 2027 / 1 Jul 2027 for revenue < AED 50M | **Confirmed** (MD 244 Art. 5(1)(b)). |
| "Five-corner Peppol / PINT-AE model" | Peppol with PINT-AE is confirmed. The corner model was not re-checked here. |

## What this means for HexaBill (engineering, accountant to confirm per client)
- **Every operating client is likely in scope, including Gulf Harvest** (no VAT registration, but has a Corporate Tax registration). Its TIN would be the first 10 digits of its CT TRN. That is still not a VAT TRN; the existing rule against printing it as one stands. Each client's revenue band and deadline must be confirmed from its latest financial statements.
- **FrozenHub 1 (tenant 20) and FrozenHub 2 (tenant 23) share legal details.** If they are one legal person, they have **one TIN and one participant ID across two HexaBill tenants**. ASP configuration must allow that without merging tenant data or VAT figures. This is an owner/accountant question before EINV-05.
- **Classify every sale:**
  - business buyer (in scope, identified by TRN/TIN);
  - consumer (B2C, out of scope for now);
  - Tax Group member (out of scope until 31 Dec 2028).

  `Customer` needs a buyer-type field and a TIN; today it has only `Trn` and free-text `CustomerType` (EINV-01).
- **The 14-business-day window and credit notes in scope** confirm EINV-02: once an invoice is transmitted, edits go through credit notes, not in-place changes.
- **The VAT/discount order (VAT-T4) must be settled first.** PINT-AE computes tax on the amount after allowances, so invoices built the current way would not validate.
- **Retention:** keep the submitted XML/JSON payload and the ASP status/response per document (EINV-04 outbox and status log).

## Still to verify (before EINV-03/04)
- Full text of the Cabinet Decision that replaced No. 106 (number, effective date, schedule).
- Current PINT-AE specification version and mandatory fields (MoF/FTA publication).
- The full ASP register (rows 54 onward) at the time an ASP is chosen; check the chosen ASP's sandbox and API terms directly with them.
