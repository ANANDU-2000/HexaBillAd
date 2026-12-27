# Issue tracker (persistent)

IDs are stable. Status: Fixed (commit), Open, Won't fix (reason). Evidence paths are under build-clarity/pe2/ in the project files.

## Shared design system (root causes)
| ID | Defect | Where it showed | Root cause | Status |
|---|---|---|---|---|
| SYS-001 | Amounts shown three ways ("AED 1.00", "1.00 AED", "Dr: 1.00 AED") | every list and figure card | screens formatted money themselves with formatCurrency strings | Fixed 66c5e7a, round 12: `moneyText` in Money.jsx, applied automatically in StatStrip and ModernTable |
| SYS-002 | Page titles 28, 30 or 34 px depending on page | all pages | ListPage/PageHeader and a global CSS rule grew titles to 34 px at 1280 px | Fixed round 12: one 28 px title from 640 px up |
| SYS-003 | Old bordered cards and 18 px section titles beside new cards | Settings, Customer detail, Payments, Expenses, Users, platform dashboard, Reports | legacy class strings copied per page | Fixed round 12 sweep (14 files) |
| SYS-004 | Tables scroll sideways at 1024–1440 px | Billing history, Sales ledger, Outstanding, Activity log, quotation editor | columns had no breakpoint priority; names wrapped or forced width | Fixed 9232615 |
| SYS-005 | Two back controls on detail and editor pages | quotations, agreements, salary certificates, returns, customer/product/supplier/branch/route detail | shell back arrow plus page link | Fixed 133a8d0 |
| SYS-006 | Repeated Print, PDF, Edit price buttons on every row | 5 list pages | per-page row action buttons | Fixed c1fa266 |
| SYS-007 | Red used for any unpaid amount | lists, figure cards | status tone mapped unpaid to danger | Fixed 3ec88d1 (red only overdue) |
| SYS-008 | Chart panels fixed at 400 px regardless of data | Reports | fixed ResponsiveContainer height | Fixed round 12: chartHeight(n) |
| SYS-009 | Three stacked rows of navigation on Reports (areas, reports, period) inside a card | Reports | ReportSwitcher plus a separate period row | Fixed round 12: two rows, no card |
| SYS-010 | Platform pages had a tall title bar repeating the page title | 11 platform pages | SuperAdminLayout header | Fixed 07b7bd6 |
| SYS-012 | Filter chips and tab strips scroll sideways on tablets | Expenses, Settings and other list pages at 768–1024 px | ListPage filter row never wrapped; tab padding fixed at 12 px | Fixed round 12: filter row wraps from 768 px; tabs 10 px padding below 1280 px |
| SYS-013 | Tables scroll slightly at 768 px portrait | Billing history, Payments, Customer detail, Activity log | select and low-priority columns shown at every tablet width | Fixed round 12: select column, Remarks and Record show from 1024 px. Trade-off: bulk select is not offered in tablet portrait |
| SYS-014 | Text below AA contrast (74 places on 29 pages): white on #007AFF sidebar item, bright green, red and orange status text on white, grey #AEAEB2 used for text | most pages | status DEFAULT colours used as text; primary #0071E3 on grey fills; neutral-400 used for text | Fixed round 12: primary 600 is #0066CC, status text uses the -fg shades, neutral-500 for muted text, success solid #1E7D36. About 16 nodes remain, mostly on the locked Dashboard top cards |
| SYS-015 | POS round-off field and payment method selects had no accessible name | POS | labels missing | Fixed round 13 (screen-reader labels only, no visual change) |
| SYS-011 | Long tab strips overflow on phones | Reports, Dashboard, VAT, Profit | segmented controls had no phone form | Fixed 484416d (PhonePicker) |

## Page-specific
| ID | Page | Defect | Status |
|---|---|---|---|
| PG-001 | Sales ledger | 11 columns, wrapping names, tiny icon actions, unclear Dr | Fixed (round 10) |
| PG-002 | Worksheet | 5 squeezed figures, oversized cash card, separate date area | Fixed (round 10) |
| PG-003 | Daily close | one long form | Fixed d7835ed (3 steps) |
| PG-004 | Settings | long company tab with no way to jump | Fixed round 13: one section at a time, unsaved note |
| PG-005 | Expenses | period chips scroll ~20 px at 1024 px | Fixed round 12: one compact period select; filter rows wrap from 768 px (SYS-012) |
| PG-006 | More | nearly empty page on desktop | Fixed round 13: All tools index with search |
| PG-007 | Help, Feedback | older visual style | Fixed round 13 |
| PG-008 | Platform search | only a search box until you type | Fixed round 12: explains what it finds |
| PG-009 | Customer detail | details card lists empty fields as N/A | Fixed round 12: Not added, muted |
| PG-010 | Daily close | browser date box format | Won't fix: native picker keeps phone keyboards and accessibility |

| PG-011 | Pending bills | Bills button duplicated the row expand | Fixed round 13 |
| PG-012 | Customer detail | four competing header buttons | Fixed round 13: two actions and a menu |
| PG-013 | Platform companies | five small icon buttons per row | Fixed round 13: Open plus a menu |
| PG-014 | Dashboard top cards | about 16 small text items below AA contrast | Won't fix: owner asked on 27 Dec for the Dashboard to stay exactly as approved |
| PG-015 | Expenses | filter chips wrapped at 1024 px | Fixed round 15 |
| PG-016 | VAT, returns, staff activity | amounts not in shared figure style | Fixed round 15 |
| PG-017 | Platform audit logs | two blue buttons in the filter row | Fixed round 15 |
| PG-018 | Dashboard | status cards strip had been removed; global tokens changed POS and Dashboard figures | Fixed round 17: Dashboard restored from feature/native-apps; POS and Dashboard scoped to the old colours, digits and amount format; pixel-compared with no content difference |
