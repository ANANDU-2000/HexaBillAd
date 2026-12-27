# HexaBill UI/UX issues

Priority: P0 broken or unreadable, P1 wrong or misleading, P2 cluttered, P3 polish.
Found from the owner's screenshots (`problems-phone.png`, `NOTES.txt`) and checked again locally at 390 px.

| # | P | Page | Issue | Cause | Status |
|---|---|---|---|---|---|
| 1 | P0 | Assistant (phone) | The four suggestion cards print their hint text over the next card | Global rule forced `white-space: nowrap` on every button, including card buttons with a title and hint | Fixed: card buttons (`flex-col`, `text-left`) and tabs keep normal wrapping |
| 2 | P0 | Platform Settings (phone) | Six section tabs squeeze into circles and the labels overlap | Tab buttons could shrink to zero and were turned into pills | Fixed: grouped rows that open one section at a time |
| 3 | P0 | Company detail, SuperAdmin (phone) | Top action buttons became unreadable circles; ID chip and health card squeezed | One fixed row for name, ID and four buttons | Fixed: name and status, then ID, then actions that wrap |
| 4 | P0 | Reports > Outstanding bills (phone) | Red Export PDF button cut off at the right | Header row could not wrap | Fixed: header stacks; export is a neutral action |
| 5 | P1 | Any unknown address | Showed "Server Error" | The catch-all route defaulted to status 500 | Fixed: shows Page Not Found (404) with Go back |
| 6 | P1 | Settings | "Export Settings" button did nothing | No action wired | Removed |
| 7 | P1 | SuperAdmin `/api/settings` | Returns 500 "Failed to retrieve settings" | Backend | Open, left on purpose: no API changes in this work. Needs a backend fix |
| 8 | P2 | Settings (phone) | Tabs plus a "Jump to section" picker plus long form | Desktop pattern compressed | Fixed: grouped rows first, section picker only inside a section |
| 9 | P2 | List pages (phone) | Four rows of controls before the first item | Filter chips always shown | Fixed: chips fold behind a Filters button beside search |
| 10 | P2 | Reports > Outstanding bills | Green "Apply Filter" link-style button | Mixed colour meaning | Fixed: blue tinted Apply button |
| 11 | P2 | Add product | 13 fields and long hints all at once | Every optional field shown | Fixed: optional fields fold under More details (open when used or in error) |
| 12 | P2 | Add customer | Customer type select cut off ("Credit (Can have outstanding ba") | Long option labels | Fixed: Credit / Cash with one hint line |
| 13 | P1 | All amounts | 27714.56 AED with no thousands separators | formatCurrency used toFixed | Fixed: 27,714.56 AED everywhere |
| 14 | P2 | Reports | ISO dates in header and chart axes; expense list without scale | Raw data shown | Fixed: 27 Dec 2024 – 27 Dec 2026, short axis days, compact axis numbers, share bars |
| 15 | P2 | New return | Back button narrower than a touch target | Text-only button | Fixed: padded blue text button |
| 16 | P2 | VAT report | Six export and action buttons in three styles; Excel export the loudest button; full pink totals panel | Mixed button styles | Fixed: one quiet style, green validation note, neutral totals |
| 17 | P2 | Daily close (desktop) | Fields stretched across the page; count fields loose under the summary | Two-column grid with full-width fields | Fixed: setup on one row, Your count card, readable page width |
| 18 | P2 | New quotation | Outlined boxes; prefilled letter text pushes line items down | Every section open | Fixed: soft panels, letter text folds |
| 19 | P3 | New agreement | Fixed first-party block always open | | Fixed: folds away, Second party heading |
| 20 | P2 | Help | Search with no match showed nothing | No empty state | Fixed: "No answers for …" with Clear search |
| 21 | P3 | Route map (phone) | Search with no match showed nothing while the sheet is lowered | Message lived in the hidden list | Fixed: message shows under the search |
