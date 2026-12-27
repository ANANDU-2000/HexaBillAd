# HexaBill quality matrix

Each page is scored out of 10 from screenshots I looked at (round noted) plus the automated checks. Scores are my judgement, not usability-test results, and I kept them low where I only have automated evidence.

Bands: below 5 major redesign · 5–6 significant refinement · 7–8 good, polish needed · 9–10 approved. No page is at 9 yet.

Dimension marks (G good, M minor issue, X problem), in order: Layout, Positioning, Navigation, Tabs/toolbar, Align/spacing, Typography, Colour/contrast, Cards/tables, Interaction, Mobile, Accessibility, Function.

| Page | Area | Marks | Score | Evidence | Remaining problems |
|---|---|---|---|---|---|
| /vat-return | Reports | `GGMGGGGMGMMG` | 7 | r6 shots 1440/390; 7-size sweep | Detail tables still wide on phones; Recalculate/Export wording could be plainer; summary repeats period text. |
| /reports | Reports | `GGMGGGGMGMMG` | 7 | r4 shots 1440/768/390 | Phone view only lightly changed; chart has no comparison period; expense list max 8 rows. |
| /reports/outstanding | Reports | `MGMGMGGMGGMG` | 6 | r1 shots 390 | Desktop table dense; filter card and list are separate cards. |
| /profit-history | Reports | `GGMGGGGMGMMG` | 7 | r5 shot 1440 | Empty-day state is a bare table header; phone not reviewed by eye. |
| /worksheet | Reports | `MMMMMGGMMMMG` | 6 | r5 contact sheet | Two donut charts side by side compete; period chips at top right detached from title. |
| /daily-close | Operations | `GGMGGGGGGMMG` | 7 | r3 shots 1440/390 | Expected-cash card and capital card have unequal heights; history list plain. |
| /pending-bills | Receivables | `MGMMGGGMGMMG` | 6 | r6 contact sheet | Uses its own table, not the list card; Bills/Pay buttons repeat on every row. |
| /ledger | Receivables | `GGMGGGGGGGMG` | 7 | r4 shots 1440/390 | Statement view (after picking a customer) not recomposed. |
| /customers/:id | Customers | `GGMMGGGGGMMG` | 7 | r6 shot 1440 (id 5) | Four header actions at one weight; PDF statement section below the fold. |
| /customers | Lists | `GGMGGGGMGGMG` | 7 | r5 shots 1440/390 | Table columns not tuned; Collect button on every row. |
| /products | Lists | `GGMGGGGMGGMG` | 7 | r5 shots | Barcode and expiry columns mostly empty in sample data. |
| /products/:id | Products | `GGMMGGGGGMMG` | 7 | r6 shot 1440 (id 5) | Movement table has no paging control in view; identity card wide and sparse. |
| /payments | Lists | `GGMGGGGMGGMG` | 7 | r5 shot 1440 | Bulk Payment and Add Payment side by side at near-equal weight. |
| /purchases | Lists | `GGMGGGGMGGMG` | 7 | sweep + r1 phone | Pending/unpaid tiles above the list repeat the tabs' counts. |
| /expenses | Lists | `MGMMMGGMGGMG` | 6 | r5 shot 1440 | Toolbar outside the list card; VAT warning bar and total card stack before the table. |
| /suppliers | Lists | `GGMGGGGMGGMG` | 7 | sweep | Empty state only; not reviewed with data. |
| /billing-history | Lists | `GGMGGGGMGGMG` | 7 | r5 shot 390 | Long invoice numbers truncate on phones. |
| /sales-ledger | Lists | `MGMMGGGMGGMG` | 6 | r1 phone | Own toolbar, not the list card; four summary tiles above the list. |
| /pricelist | Lists | `GGMGGGGMGGMG` | 7 | sweep | Not reviewed by eye this round. |
| /delivery-notes | Lists | `GGMGGGGMGGMG` | 7 | sweep | Not reviewed by eye this round. |
| /stock-adjustments | Inventory | `GGMGGGGMGGMG` | 7 | r5 contact sheet | No stock overview above the history; date filter is a lone chip. |
| /quotations | Documents | `GGMGGGGMGGMG` | 7 | sweep | Not reviewed with data. |
| /quotations/new | Documents | `GGMMGGGMGMMG` | 7 | r3 shot 1440 | Header has six actions; line-item editor cramped below 1280. |
| /agreements | Documents | `MGMMGGGMGGMG` | 6 | r6 contact sheet | Own list layout, not the list card. |
| /agreements/new | Documents | `GGMMGGGGGMMG` | 7 | r3 | Header actions as in quotations. |
| /salary-certificates | Documents | `GGMGGGGMGGMG` | 7 | sweep | Empty state only. |
| /salary-certificates/new | Documents | `MGMMGGGMGMMG` | 6 | r6 contact sheet | Long form, nothing folded; preview and form equal width. |
| /documents | Documents | `MGMMGGGMGGMG` | 6 | r6 contact sheet | Empty state only; upload is the only action. |
| /returns/create | Sales | `MGMMMGGMMMMG` | 5 | r6 contact sheet | Invoice picker is a plain list; no step indicator for pick invoice → items → confirm. |
| /branches | Masters | `GGMGGGGMGGMG` | 7 | r5 shot 1440 | Routes tab table sparse. |
| /routes | Masters | `GGMGGGGMGGMG` | 7 | sweep | Same page as branches (Routes tab). |
| /my-routes | Driver | `MGMGGGGGGGMG` | 7 | r6 | Narrow single column on desktop by design (driver use). |
| /route-map | Driver | `GGMGGGGMGGMG` | 7 | r3 phone | Map tiles need network; list sheet only. |
| /users | Admin | `GGMMGGGMGGMG` | 7 | r6 contact sheet | Staff activity table long and dense. |
| /settings | Admin | `GGMGGGGGGGMG` | 8 | r2 shots 390/768/1280 | Desktop tabs still a pill row inside a card. |
| /profile | Admin | `MGMGGGGMGGMG` | 7 | r6 contact sheet | Email/name/phone grid and avatar card unbalanced. |
| /backup | Admin | `MGMMGGGMGGMG` | 6 | r6 contact sheet | History empty state small; two buttons at top equal weight. |
| /audit | Admin | `GGMGGGGMGGMG` | 7 | r6 contact sheet | Summary column truncates long changes. |
| /more | Navigation | `MGMGGGGGGGMG` | 7 | r6 | Mostly empty on desktop (phone-first page). |
| /help | Support | `GGMGGGGGGGMG` | 7 | r3 | FAQ long; no back-to-top. |
| /feedback | Support | `GGMGGGGGGGMG` | 7 | r6 | Type cards could be a segmented control. |
| /legacy/invoices | Archive | `GGMGGGGGGGMG` | 7 | r6 | Empty state only. |
| /assistant | AI | `MGMGGGGGGGMG` | 7 | r1 phone | No business context beside the conversation on desktop. |
| /dashboard (below top cards) | Dashboard | `MGMMGGGMGGMG` | 6 | r6 contact sheet | Top cards locked by owner. Below: many equal cards; analytics and top lists not prioritised. |
| /pos | POS | `-` | - | locked | Locked by owner; not scored. |
| /recurring-invoices | — | `-` | - | sweep | Feature switched off in this company: the route opens the dashboard. |
| SuperAdmin /superadmin/settings | Platform | `GGMGGGGGGGMM` | 8 | r1 shots | Settings load returns a server error (backend). |
| SuperAdmin /superadmin/tenants/:id | Platform | `GGMGGGGGGGMG` | 7 | r1 shots | Other tabs (users, invoices, limits) not recomposed. |
| SuperAdmin dashboard | Platform | `MMMMMGGMMMMG` | 6 | r1 (Dec 26) + sweep | Not recomposed in rounds 4–6. |
| SuperAdmin companies | Platform | `MGMMGGGMGGMG` | 6 | Dec 26 + sweep | Not recomposed in rounds 4–6. |
| SuperAdmin search, audit logs, error logs, health, AI, demo requests, SQL console | Platform | `MMMMMGGMMMMG` | 6 | sweep only | Not reviewed by eye in rounds 4–6. |

Pages scored: 49 · average 6.7 · at 7–8: 35 · at 5–6: 14 · below 5: 0.

## Product-wide findings

- **Sidebar:** grouping is by data type (Transactions, Masters, Operations, Reporting, System) with a coloured tile on every item, so everything has the same weight. Proposal, not yet built: group by daily work (Sell, Get paid, Buy and spend, Stock, Reports, Admin), keep colour only on the active item and section headers in small grey caps. Waiting on the owner because the coloured tiles were part of the approved Apple style.
- **Dates:** report headers now read 1 Nov 2026; native date fields still follow the browser's locale (11/01/2026 in a US browser). Tables still use 25/12/2026.
- **Colour:** red now means overdue or an error on the VAT report; other pages still use red for any amount owed (for example Dr balances).
- **Lists:** one shared list card (round 5) fixed tab placement on 12 pages; pages with their own toolbars (sales ledger, expenses, pending bills, agreements) still differ.
