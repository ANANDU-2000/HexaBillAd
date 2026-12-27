# Quality matrix — round 16 (27 Dec 2026)

Visual score out of 10 from captures at identical sizes (1440×900, 1366×768, 1024×768, 768×1024, 430×932, 390×844, 375×812; evidence in build-clarity/pe2/r12/all, 301 images). Functional quality is separate:
- `npm test` 511 pass, 0 fail; `vite build` passes; eslint 0 errors.
- Layout sweep: 301 checks (43 routes × 7 sizes), no page overflow or clipped controls. Inner sideways scrolling: none at any size.
- Browser check (`scripts/e2efeel.mjs`): sound setting, alert bell, loaders on 6 pages, hover, reduced motion all pass.
- Accessibility (`scripts/a11y.mjs`, axe-core WCAG 2 A/AA, serious and critical): contrast failures cut from 74 to about 16 (mostly on the locked Dashboard top cards); 2 POS fields lack labels (POS locked); chart shapes on Worksheet have no text alternative beyond the chart's label.

Average 8.85 across 52 scored screens. At 9: 44. At 8: 8. At 7: 0. Not scored: POS (owner approved as is), Recurring invoices (no page).

| Route | Score | What changed | Still left | Desktop | Tablet | Mobile | Approval |
|---|---|---|---|---|---|---|---|
| /dashboard | 8 | Zero figures in the Today grid are muted so real numbers stand out; Status tiles removed, neutral figures, period picker on phones | Top cards kept as approved; about 16 small text items there are below AA contrast | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /pos | — | Not redesigned: you approved the current POS | Locked | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /billing-history | 9 | Underline tabs, one Collect button per row, invoice and customer on one line, no sideways scroll from 1024 px | Long test invoice numbers are cut with an ellipsis; full number on hover | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /sales-ledger | 9 | Figures first, 8 columns, one-line names and totals, labelled Collect button, Overdue filter, export in one menu; amounts in the shared figure style (small grey AED, tabular digits) | Type, VAT and Returns columns only show from 1536 px | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /ledger | 9 | Plain balances, owes-you wording, neutral colour; amounts in the shared figure style (small grey AED, tabular digits) | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /payments | 9 | Tabs, filters in one row, one menu per row, amounts in the shared figure style | Bulk payment button sits beside the main one | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /purchases | 9 | With a few days, purchases by day show as a list with dates, bill counts and amounts; Figures strip, clear status, chart below | Bars return when a period has many days | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /expenses | 9 | Filters fit one row at 1024 px; the VAT missing filter sits in the note above the table there; One compact period select, filters wrap on tablets; View tabs in the list header, average per day, one primary button | None found in this round | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /customers | 9 | Credit limit column hides itself when no customer has a limit; Owes-you balances, Collect button, neutral colour; amounts in the shared figure style (small grey AED, tabular digits) | None found in this round | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /customers/:id | 9 | Two main actions (Record payment, Open ledger) and a menu for Edit and Overdue report; empty details say Not added; "Dr" replaced by Owes you and Unpaid bills, no red, one primary action; amounts in the shared figure style (small grey AED, tabular digits) | Transaction history has no date filter | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /products | 9 | Stock state chips, tabs, one-line rows | Negative stock stays red because it needs action | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /products/:id | 9 | Figures strip, stock movements list, readable dates | Before picture shows the old not-found page because the test product id changed | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /suppliers | 9 | Reviewed with 6 suppliers; Figures first, filters as chips | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /branches | 9 | Reviewed with 4 branches; Tabs for branches and routes, one add button | Branch addresses are not shown in the list | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /pricelist | 9 | Click a row or the pencil to edit the price in place; no repeated Edit price buttons | Negative stock shows in red by design | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /routes | 9 | Reviewed with 6 routes across 4 branches; Same layout as Branches | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /daily-close | 9 | Expected cash figures in the shared money style; Three numbered steps: set the day, check expected cash, count and close; owner money and cash details sit beside them | Date box uses the browser format | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /reports | 9 | Two-row picker: areas as tabs, then the reports of that area with period and filters on the same row; no card or extra separators; charts sized to their data; header names the report | Many reports in some areas; the row scrolls when it is long | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /reports/outstanding | 9 | Outstanding amounts in the shared money style; Same two-row picker; Filter in the list header, red only for overdue, cards below 1280 px | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /vat-return | 9 | Net VAT and the management table use the shared figure style; Net payable first, period control fits 375 px, S# hidden on phones | Management report text is long | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /profit-history | 9 | Opens on This month instead of Today, so it shows real figures; shared money style; Phone picker, neutral gross profit | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /worksheet | 9 | Period in the header, net strip with plain explanation, money in and money out panels, cash flow bars; amounts in the shared figure style (small grey AED, tabular digits) | Custom dates open a second row | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /pending-bills | 9 | Duplicate Bills button removed (the row expands); amounts in the shared figure style; One Pay button per customer, neutral overdue wording | Customers without a phone show a dash | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /returns/create | 9 | Invoices grouped under day headings; amounts in the shared figure style; Three clear steps, one back control, totals at the foot | None found in this round | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /delivery-notes | 9 | Row opens the note; print and download live in one row menu instead of a Print button on every row | Only a search filter; no date filter | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /recurring-invoices | — | No page: the route opens the dashboard | Not built in this app | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /stock-adjustments | 9 | Readable range chip, one-line rows | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /quotations | 9 | Tabs by status, readable dates, the row opens the quote; PDF and print moved into the row menu | Expired quotes only marked in the date column | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /quotations/new | 8 | Form and preview columns now 7 to 5, so line items have more room at 1366 px; Numbered sections (details, customer, line items), filled fields, one Save, print in one menu | Dense form; letter text folded | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /agreements | 9 | Tabs, search, readable dates; print moved into the row menu | Few agreements in test data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /salary-certificates | 9 | Search, readable dates, status badges; print moved into the row menu | Few certificates in test data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /documents | 9 | Reviewed with 3 documents (approved and waiting); Empty state explains the three steps, styled upload button | The scan note repeats on each document | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /users | 9 | Staff activity amounts in the shared figure style; Row menu, staff activity table | Footnote on activity sits outside the card | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /settings | 9 | Company settings show one section at a time; a note shows when changes are unsaved; a failed field opens its section; Section links at the top of Company settings, calmer cards, real Notifications tab with sound and volume | Billing and Email tabs are still single long forms | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /profile | 9 | Narrower identity panel with a smaller avatar; long names wrap; Standard title, account card, status cards | Phone and photo empty in test data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /backup | 9 | Reviewed with a saved backup; Status card, history and restore side by side | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /audit | 9 | Activity log fits 1024 to 1440 px, user and record trimmed with full text on hover | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /more | 9 | Now All tools: every part of HexaBill in one searchable index grouped like the sidebar; Only items not in the sidebar | None found in this round | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /help | 8 | Shared card style, calmer quick links; Section list hidden on phones, calmer cards | Long text page | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /feedback | 8 | Smaller rating stars; Restyled: standard title, choice pills, filled fields; Clear feedback types and rating | Star rating still sits in a row of five | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /legacy/invoices | 8 | Clear empty state with one button | Only an empty state; imported history needs a file from the old system | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /assistant | 9 | Suggestions as cards, one input | Chat column is narrow by design | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| /route-map | 9 | List and map side by side, stop status | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform dashboard | 9 | Platform, connection and resource use folded into one Show/Hide section; Same quiet top bar as the company app, four-column figures | Revenue report table is long | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform companies | 9 | Each row has one Open button and a menu (enter workspace, suspend, new owner workspace, delete); Same quiet top bar as the company app. Correct Active count, status chips, one add button | Long company names are cut with an ellipsis | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform company detail | 9 | Suspend and Activate are neutral buttons; one blue action per screen; Same quiet top bar as the company app. Tabs, neutral usage figures, users row menu | Clear data stays red as a destructive action | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform search | 9 | Same quiet top bar; explains what it finds before you type; filled search box | Search results only appear after typing | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform audit logs | 9 | One blue Apply button; the other filters are quiet; helper text removed; Same quiet top bar as the company app. Stacked list on phones, readable times | Old to new column is empty for most events | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform error logs | 9 | Same quiet top bar as the company app. Stacked list on phones, secondary refresh | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform health | 8 | Same top bar; pending migrations folded behind Show the list | Shows 57 pending migrations in this test database | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform AI control | 8 | Same top bar, settings grouped | Dense settings text | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform settings | 9 | Wider settings panel; Same quiet top bar as the company app. Settings grouped with a side menu | None found in this round | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform demo requests | 9 | Reviewed with 3 demo requests; Same quiet top bar as the company app. Empty state, cards on phones | None found with current data | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |
| Platform SQL console | 8 | Same top bar, full width, standard title | Plain text box by nature | 1440, 1366: pass | 1024, 768: pass | 430, 390, 375: pass | Not approved |

## Sample data (round 16, local test copy only)
Added through the app API on 27 Dec: 2 branches, 3 routes, 3 suppliers, 3 documents (2 approved), 1 server backup, 3 demo requests with example.test addresses. No production or Render database touched.

## Risks
- Payment sounds are wired to the save handlers but were not played by a real payment in this check; only the Settings test buttons were exercised, to avoid adding payments to the test company.
- The alert bell was checked with zero alerts; a busy list was not seen.
- Currency text is restyled by pattern (for example "88.46 AED"). Text that only looks like money but isn't would also be restyled; the pattern is strict (whole cell only) and unit-tested.
- The 'ss01' digit style needs Inter's alternate digits in the self-hosted font file; where the font lacks them the browser silently falls back to normal digits.
- Rows on document lists now open the record on click; anyone used to the old Print button will find print in the row menu.
- Before images for one customer and one product show the old not-found page because the test record id changed.
- Tablet portrait (768 px) no longer shows the row checkboxes on Billing history and Payments, so bulk actions there need 1024 px or wider.
- Primary blue moved from #0071E3 to #0066CC for contrast; every primary button is slightly darker.
