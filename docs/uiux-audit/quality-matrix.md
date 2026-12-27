# HexaBill quality matrix and route tracker

Scores out of 10 are my judgement from screenshots plus automated checks, not usability tests, and I kept them low where I only have automated evidence. Bands: below 5 major redesign · 5–6 significant refinement · 7–8 good, polish needed · 9–10 approved. **No page is approved (9+) yet.**

Verification: **auto** = passed the layout script (no sideways scroll, no clipped, squeezed or off-screen controls, no script errors) in round 7 at 1440, 1366, 1024, 768, 430, 390 and 375 wide (SuperAdmin at 1440, 768, 390). **eye** = I looked at the screenshot at that size. Functional: the 506 unit tests pass; no live sale, payment or filing was placed.

Dimension marks (G good, M minor, X problem): Layout, Positioning, Navigation, Tabs/toolbar, Align/spacing, Typography, Colour, Cards/tables, Interaction, Mobile, Accessibility, Function.

| Route | Module | Score | Marks | Fixes implemented | Desktop | Tablet | Mobile | Before/after | Remaining issues | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| /vat-return | Reports | 7 | `GGMGGGGMGMMG` | r4 layout rebuilt; r5 tables; r6 one period picker, net VAT leads, neutral colour, TRN note, readable dates | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Detail tables still wide on phones; Recalculate/Export wording could be plainer; summary repeats period text. | Polish needed |
| /reports | Reports | 7 | `GGMGGGGMGMMG` | r2 money/dates/axes/expense bars; r4 two-level picker in one card | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Phone view only lightly changed; chart has no comparison period; expense list max 8 rows. | Polish needed |
| /reports/outstanding | Reports | 6 | `MGMGMGGMGGMG` | r1 header/filter stack, neutral export | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Desktop table dense; filter card and list are separate cards. | Refinement needed |
| /profit-history | Reports | 7 | `GGMGGGGMGMMG` | r5 period segmented, figures, bills card with tabs and search | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Empty-day state is a bare table header; phone not reviewed by eye. | Polish needed |
| /worksheet | Reports | 6 | `MMMMMGGMMMMG` | — | auto | auto | auto | before only (zip) | Two donut charts side by side compete; period chips at top right detached from title. | Refinement needed |
| /daily-close | Operations | 7 | `GGMGGGGGGMMG` | r3 setup row, Your count card | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Expected-cash card and capital card have unequal heights; history list plain. | Polish needed |
| /pending-bills | Receivables | 7 | `MGMMGGGMGMMG` | — | auto | auto | auto | before only (zip) | Reviewed r7: one-row header with search and total works; Pay repeated on every row; nested bill tables use 12px text. | Polish needed |
| /ledger | Receivables | 7 | `GGMGGGGGGGMG` | r4 receivables overview | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Statement view (after picking a customer) not recomposed. | Polish needed |
| /customers/:id | Customers | 7 | `GGMMGGGGGMMG` | r6 identity header, activity beside details | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Four header actions at one weight; PDF statement section below the fold. | Polish needed |
| /customers | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto, eye | auto | auto, eye | build-clarity/pe2/r4/after | Table columns not tuned; Collect button on every row. | Polish needed |
| /products | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto, eye | auto | auto, eye | build-clarity/pe2/r4/after | Barcode and expiry columns mostly empty in sample data. | Polish needed |
| /products/:id | Products | 7 | `GGMMGGGGGMMG` | r6 Deactivate set apart | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Movement table has no paging control in view; identity card wide and sparse. | Polish needed |
| /payments | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto, eye | auto | auto, eye | build-clarity/pe2/r4/after | Bulk Payment and Add Payment side by side at near-equal weight. | Polish needed |
| /purchases | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Pending/unpaid tiles above the list repeat the tabs' counts. | Polish needed |
| /expenses | Lists | 6 | `MGMMMGGMGGMG` | r5 view tabs | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Toolbar outside the list card; VAT warning bar and total card stack before the table. | Refinement needed |
| /suppliers | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Empty state only; not reviewed with data. | Polish needed |
| /billing-history | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto, eye | auto | auto, eye | build-clarity/pe2/r4/after | Long invoice numbers truncate on phones. | Polish needed |
| /sales-ledger | Lists | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Own toolbar, not the list card; four summary tiles above the list. | Refinement needed |
| /pricelist | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Not reviewed by eye this round. | Polish needed |
| /delivery-notes | Lists | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Not reviewed by eye this round. | Polish needed |
| /stock-adjustments | Inventory | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | No stock overview above the history; date filter is a lone chip. | Polish needed |
| /quotations | Documents | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Not reviewed with data. | Polish needed |
| /quotations/new | Documents | 7 | `GGMMGGGMGMMG` | r3 soft panels, letter text folds | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Header has six actions; line-item editor cramped below 1280. | Polish needed |
| /agreements | Documents | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Own list layout, not the list card. | Refinement needed |
| /agreements/new | Documents | 7 | `GGMMGGGGGMMG` | r3 first party folds | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Header actions as in quotations. | Polish needed |
| /salary-certificates | Documents | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Empty state only. | Polish needed |
| /salary-certificates/new | Documents | 6 | `MGMMGGGMGMMG` | — | auto | auto | auto | before only (zip) | Long form, nothing folded; preview and form equal width. | Refinement needed |
| /documents | Documents | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Empty state only; upload is the only action. | Refinement needed |
| /returns/create | Sales | 7 | `GGMGGGGGGGMG` | r7 steps, back link, one invoice card | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Steps 2 and 3 (pick items, confirm) not recomposed. | Polish needed |
| /branches | Masters | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto, eye | auto | auto, eye | build-clarity/pe2/r4/after | Routes tab table sparse. | Polish needed |
| /routes | Masters | 7 | `GGMGGGGMGGMG` | r5 one list card with view tabs | auto | auto | auto | build-clarity/pe2/r4/after | Same page as branches (Routes tab). | Polish needed |
| /my-routes | Driver | 7 | `MGMGGGGGGGMG` | r6 left aligned, standard title | auto | auto | auto | build-clarity/pe2 (r4/r6 compare) | Narrow single column on desktop by design (driver use). | Polish needed |
| /route-map | Driver | 7 | `GGMGGGGMGGMG` | r3 empty search state | auto | auto | auto | build-clarity/pe2 (r4/r6 compare) | Map tiles need network; list sheet only. | Polish needed |
| /users | Admin | 7 | `GGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Staff activity table long and dense. | Polish needed |
| /settings | Admin | 8 | `GGMGGGGGGGMG` | r2 grouped rows on phones | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Desktop tabs still a pill row inside a card. | Polish needed |
| /profile | Admin | 7 | `MGMGGGGMGGMG` | — | auto | auto | auto | before only (zip) | Email/name/phone grid and avatar card unbalanced. | Polish needed |
| /backup | Admin | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | History empty state small; two buttons at top equal weight. | Refinement needed |
| /audit | Admin | 7 | `GGMGGGGMGGMG` | — | auto | auto | auto | before only (zip) | Summary column truncates long changes. | Polish needed |
| /more | Navigation | 7 | `MGMGGGGGGGMG` | — | auto | auto | auto | before only (zip) | Mostly empty on desktop (phone-first page). | Polish needed |
| /help | Support | 7 | `GGMGGGGGGGMG` | r3 empty search state | auto | auto | auto | build-clarity/pe2 (r4/r6 compare) | FAQ long; no back-to-top. | Polish needed |
| /feedback | Support | 7 | `GGMGGGGGGGMG` | — | auto | auto | auto | before only (zip) | Type cards could be a segmented control. | Polish needed |
| /legacy/invoices | Archive | 7 | `GGMGGGGGGGMG` | — | auto | auto | auto | before only (zip) | Empty state only. | Polish needed |
| /assistant | AI | 7 | `MGMGGGGGGGMG` | r1 readable suggestion cards | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | No business context beside the conversation on desktop. | Polish needed |
| /dashboard (below top cards) | Dashboard | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Top cards locked by owner. Below: many equal cards; analytics and top lists not prioritised. | Refinement needed |
| /pos | POS | - | `-` | locked | auto | auto | auto | before only (zip) | Locked by owner; not scored. | Locked (owner) |
| /recurring-invoices | — | - | `-` | — | — | — | — | before only (zip) | Feature switched off in this company: the route opens the dashboard. | Not active |
| SuperAdmin /superadmin/settings | Platform | 8 | `GGMGGGGGGGMM` | r1 grouped rows | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Settings load returns a server error (backend). | Polish needed |
| SuperAdmin /superadmin/tenants/:id | Platform | 7 | `GGMGGGGGGGMG` | r1 header, health card | auto, eye | auto | auto, eye | build-clarity/pe2 (r4/r6 compare) | Other tabs (users, invoices, limits) not recomposed. | Polish needed |
| SuperAdmin dashboard | Platform | 6 | `MMMMMGGMMMMG` | — | auto | auto | auto | before only (zip) | Not recomposed in rounds 4–6. | Refinement needed |
| SuperAdmin companies | Platform | 6 | `MGMMGGGMGGMG` | — | auto | auto | auto | before only (zip) | Not recomposed in rounds 4–6. | Refinement needed |
| SuperAdmin search, audit logs, error logs, health, AI, demo requests, SQL console | Platform | 6 | `MMMMMGGMMMMG` | — | auto | auto | auto | before only (zip) | Not reviewed by eye in rounds 4–6. | Refinement needed |

Scored rows: 49 · average 6.8 · 7–8: 37 · 5–6: 12 · below 5: 0 · approved: 0.

## Navigation (round 7)

Chosen structure: task-based groups (Main, Sell, Get paid, Buy and spend, Stock and routes, Reports, Documents, Admin). Evidence: the old 'Transactions' group mixed selling with spending, and 'Operations' hid nine unrelated pages behind one collapsed row; the new groups put each page with the job it serves and cut the catch-all. Item ids, links and role flags are unchanged, so every role sees exactly the same pages; the phone More sheet and the command palette read the same config. Coloured tiles kept (owner-approved style).

## POS

Look unchanged as instructed. It loads at all 7 sizes with no layout faults or script errors and its unit tests pass. No sale was placed.

## Known limits

- No page reaches 9/10. The 6-rated pages (sales ledger, expenses, worksheet, agreements and documents lists, salary certificate form, backup, dashboard below the top cards, most SuperAdmin pages) need composition work that is not done.
- Detail-page steps after the first (New return items/confirm), dialogs beyond opening checks, and SuperAdmin tabs other than overview were not recomposed.
- SuperAdmin `/api/settings` still returns a server error (backend, left as asked).
- Native date fields follow the browser's locale; tables still show 25/12/2026.
