# Route-by-route tracker (Product Experience 2.0)

Each page is scored on the owner's 14 problem areas, before and after: **G** good, **M** minor issue, **X** problem, **-** not applicable.
Columns: 1 Composition, 2 Tabs, 3 Header, 4 Toolbar, 5 Alignment, 6 Spacing, 7 Typography, 8 Cards, 9 Tables, 10 Buttons, 11 Sidebar/nav, 12 Responsive, 13 Interaction, 14 Consistency

Scores are my visual review of the before and after screenshots (desktop 1440, tablet 768, phone 390) plus the automated layout checks. They are judgements, not measurements.

| Page | Before | After | Notes |
|---|---|---|---|
| /vat-return | `X X M X M X M X M X M M M M` | `G G G G G G G G M G M G G G` | Changed: header actions + Export menu, period card, key-figures row, underline tabs on the detail. Tables in detail tabs still dense. |
| /reports | `X X M X M M M M M M M M M M` | `G G G G G M G G M G M M G G` | Changed: one toolbar card (areas as tabs, reports as segmented, period row). Phone layout only slightly changed. |
| /ledger | `M M G M G M G M G M M G M M` | `G M G M G G G G G M M G G G` | Changed: receivables overview before search and list. Statement view itself not reworked. |
| /settings (company) | `M X M M G M G M G G M X M M` | `G G G M G G G G G G M G G G` | Changed: phones get grouped rows and one section at a time; tablets and desktop keep tabs. |
| /superadmin/settings | `M X G G G M G G G G M X M M` | `G G G G G G G G G G M G G G` | Changed: grouped rows (phones drill in, desktop side list). |
| /superadmin/tenants/:id | `X M X X M M M M G X M X M M` | `G M G G G G G G G G M G G M` | Changed: header stacks, actions wrap, health card rebuilt. Other tabs on this page not reworked. |
| /reports/outstanding | `M M M X M M M M M X M X M M` | `M M G G G M G M M G M G M M` | Changed: filter card and header stack on phones; export neutral. |
| /assistant | `M G G G G M G X G G M X M M` | `M G G G G G G G G G M G G G` | Changed: suggestion cards readable on phones. |
| /daily-close | `X G G M M X M M G M M M M M` | `G G G G G G G G G M M G G G` | Changed: setup row, Your count card, readable width. |
| /quotations/new | `M G G M G M G X M M M M M M` | `G G G M G G G G M M M M G G` | Changed: soft panels, letter text folds. |
| /agreements/new | `M G G M G M G M G M M M M M` | `G G G M G G G G G M M M G G` | Changed: Second party heading, first party folds. |
| /products (add dialog) | `X G G G G X M G G M M M M M` | `G G G G G G G G G M M M G G` | Changed: optional fields fold under More details. |
| List pages (customers, products, payments, purchases, expenses, sales ledger, suppliers, billing history, price list, delivery notes, stock adjustments, salary certificates) | `G M G M G M G G M M M X M G` | `G M G G G G G G M M M G M G` | Changed on phones only: filters fold behind one button. Desktop list composition kept (it fits list pages); tables not reworked. |
| 404 page | `M G G G G G G G G M G G X G` | `G G G G G G G G G G G G G G` | Changed: Page Not Found instead of Server Error. |

## Pages not yet reworked for composition (scored only by the automated checks)

These passed the layout checks at 9 sizes (no sideways scroll, no clipped or off-screen controls, no script errors) but have not had a composition review against the 14 areas yet:
/dashboard (below the top cards), /billing-history, /customers/:id, /products/:id, /branches, /routes, /my-routes, /route-map, /pending-bills, /profit-history, /worksheet, /returns/create, /delivery-notes, /recurring-invoices, /stock-adjustments, /quotations, /agreements, /salary-certificates (+ new), /documents, /users, /profile, /backup, /audit, /more, /help, /feedback, /legacy/invoices, and the SuperAdmin dashboard, companies list, search, audit logs, error logs, health, AI, demo requests and SQL console pages.

POS and the Dashboard top cards are locked by the owner and not scored.

## Shared causes found

- Tabs, filters and segmented controls all used the same grey pill, so page navigation, view switches and filters looked alike. Now: page-level navigation and content views are underline tabs on top of the content they switch; choices inside a view (quarter, report, period) are segmented controls; filters sit in a toolbar or behind a Filters button.
- Toolbars mixed every action at one weight (six export buttons in a row). Now: one primary action per page near the title, secondary actions quiet, exports grouped in one menu.
- Key figures were inside tabs or repeated in coloured panels. Now: a key-figures row right after the controls that set them.
- A global CSS rule forced every button onto one line and turned bordered buttons into pills; it caused the phone overlaps. Card buttons and tabs are now exempt.
