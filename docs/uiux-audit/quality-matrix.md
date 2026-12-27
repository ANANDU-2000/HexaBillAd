# Quality matrix — round 11 (27 Dec 2026)

Honest visual score out of 10, read from fresh captures at 1440 px and 390 px on the same test company. Visual score is separate from function.
Functional checks: `npm test` 511 pass 0 fail, `vite build`, eslint 0 errors, layout sweep (company and platform pages at 1440, 1280, 1024, 820, 390, 375 px), and a browser check of sounds, alert bell, loaders, hover and reduced motion (`scripts/e2efeel.mjs`).

Average 8.1 across 52 scored screens. At 9: 9. At 8: 39. At 7: 4. Not scored: POS (owner approved as is), Recurring invoices (no page).

| Route | Score | What changed | Still left | Responsive sweep | Approval |
|---|---|---|---|---|---|
| /dashboard | 8 | Status tiles removed, neutral figures, period picker on phones | Top cards locked as approved; the Today grid still shows many zero tiles on a quiet day | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /pos | — | Not redesigned: you approved the current POS | Locked | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /billing-history | 9 | Underline tabs, one Collect button per row, invoice and customer on one line, no sideways scroll from 1024 px | Long test invoice numbers are cut with an ellipsis; full number on hover | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /sales-ledger | 9 | Figures first, 8 columns, one-line names and totals, labelled Collect button, Overdue filter, export in one menu; amounts in the shared figure style (small grey AED, tabular digits) | Type, VAT and Returns columns only show from 1536 px | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /ledger | 8 | Plain balances, owes-you wording, neutral colour; amounts in the shared figure style (small grey AED, tabular digits) | Card list could group by overdue first | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /payments | 9 | Tabs, filters in one row, one menu per row, amounts in the shared figure style | Bulk payment button sits beside the main one | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /purchases | 8 | Figures strip, clear status, chart below | Chart is small for its space | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /expenses | 8 | View tabs in the list header, average per day, one primary button | Period chips scroll slightly at 1024 px | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /customers | 8 | Owes-you balances, Collect button, neutral colour; amounts in the shared figure style (small grey AED, tabular digits) | Credit limit column is mostly empty for most shops | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /customers/:id | 8 | "Dr" replaced by Owes you and Unpaid bills, no red, one primary action; amounts in the shared figure style (small grey AED, tabular digits) | Before image is the old not-found page (test id changed). Customer details card lists empty fields as N/A | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /products | 8 | Stock state chips, tabs, one-line rows | Negative stock shows in red by design | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /products/:id | 8 | Figures strip, stock movements list, readable dates | Before image is the old not-found page (test id changed) | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /suppliers | 8 | Figures first, filters as chips | Sparse with only 3 suppliers | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /branches | 8 | Tabs for branches and routes, one add button | Sparse page | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /pricelist | 9 | Click a row or the pencil to edit the price in place; no repeated Edit price buttons | Negative stock shows in red by design | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /routes | 8 | Same layout as Branches | Sparse page | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /daily-close | 8 | Three numbered steps: set the day, check expected cash, count and close; owner money and cash details sit beside them | The date box uses the browser format; long form on phones | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /reports | 8 | Period picker on phones, neutral net profit | Many tabs and sub-tabs on one page | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /reports/outstanding | 8 | Filter in the list header, red only for overdue, cards below 1280 px | Table needs 1280 px with the sidebar open | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /vat-return | 8 | Net payable first, period control fits 375 px, S# hidden on phones | Management report text is long | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /profit-history | 8 | Phone picker, neutral gross profit | Test data has no costs, so most figures read 0.00 | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /worksheet | 9 | Period in the header, net strip with plain explanation, money in and money out panels, cash flow bars; amounts in the shared figure style (small grey AED, tabular digits) | Custom dates open a second row | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /pending-bills | 8 | One Pay button per customer, neutral overdue wording | Bills button and Pay sit close together | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /returns/create | 8 | Three clear steps, one back control, totals at the foot | Invoice list is long without grouping by customer | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /delivery-notes | 9 | Row opens the note; print and download live in one row menu instead of a Print button on every row | Only a search filter; no date filter | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /recurring-invoices | — | No page: the route opens the dashboard | Not built in this app | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /stock-adjustments | 8 | Readable range chip, one-line rows | Reason text is the only free text column | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /quotations | 9 | Tabs by status, readable dates, the row opens the quote; PDF and print moved into the row menu | Expired quotes only marked in the date column | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /quotations/new | 8 | Numbered sections (details, customer, line items), filled fields, one Save, print in one menu | Line items table is tight beside the preview at 1366 px | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /agreements | 9 | Tabs, search, readable dates; print moved into the row menu | Few agreements in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /salary-certificates | 9 | Search, readable dates, status badges; print moved into the row menu | Few certificates in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /documents | 8 | Empty state explains the three steps, styled upload button | Only an empty state in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /users | 8 | Row menu, staff activity table | Staff activity table is wide | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /settings | 8 | Section links at the top of Company settings, calmer cards, real Notifications tab with sound and volume | Still one long page per tab; no unsaved-changes warning | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /profile | 8 | Standard title, account card, status cards | Large empty avatar area | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /backup | 8 | Status card, history and restore side by side | No backups in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /audit | 8 | Activity log fits 1024 to 1440 px, user and record trimmed with full text on hover | Summary column only shows from 1280 px | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /more | 7 | Only items not in the sidebar | Almost empty page on desktop | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /help | 7 | Standard title, steps list with links | Long text page; no search results view | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /feedback | 7 | Clear feedback types and rating | Older visual style for the type picker | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /legacy/invoices | 8 | Clear empty state with one button | Only an empty state in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /assistant | 8 | Suggestions as cards, one input | Wide empty space on desktop | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| /route-map | 8 | List and map side by side, stop status | Map tiles are plain in test | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform dashboard | 8 | Same quiet top bar as the company app, four-column figures | Long infrastructure section | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform companies | 8 | Same quiet top bar as the company app. Correct Active count, status chips, one add button | Row icons are small | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform company detail | 8 | Same quiet top bar as the company app. Tabs, neutral usage figures, users row menu | Client controls use several coloured buttons | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform search | 7 | Same quiet top bar as the company app. Standard title and search box | Only a search box until you type | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform audit logs | 8 | Same quiet top bar as the company app. Stacked list on phones, readable times | Filter row is dense | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform error logs | 8 | Same quiet top bar as the company app. Stacked list on phones, secondary refresh | Single row in test | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform health | 8 | Same top bar; pending migrations folded behind Show the list | 57 pending migrations in this test database | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform AI control | 8 | Same top bar, settings grouped | Dense settings text | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform settings | 8 | Same quiet top bar as the company app. Settings grouped with a side menu | Icon in the title | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform demo requests | 8 | Same quiet top bar as the company app. Empty state, cards on phones | Only an empty state in test data | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |
| Platform SQL console | 8 | Same top bar, full width, standard title | Plain text box by nature | 1440, 1280, 1024, 820, 390, 375: no page overflow | Not approved |

## Risks
- Payment sounds are wired to the save handlers but were not played by a real payment in this check; only the Settings test buttons were exercised, to avoid adding payments to the test company.
- The alert bell was checked with zero alerts; a busy list was not seen.
- Currency text is restyled by pattern (for example "88.46 AED"). Text that only looks like money but isn't would also be restyled; the pattern is strict (whole cell only) and unit-tested.
- The 'ss01' digit style needs Inter's alternate digits in the self-hosted font file; where the font lacks them the browser silently falls back to normal digits.
- Rows on document lists now open the record on click; anyone used to the old Print button will find print in the row menu.
- Before images for one customer and one product show the old not-found page because the test record id changed.
