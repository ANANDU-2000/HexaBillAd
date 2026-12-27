# Design decisions (component system)

All values live in `tailwind.config.js`, `src/index.css` and the shared components in `src/components/ui`.

## Typography
| Role | Size | Where |
|---|---|---|
| Page title | 28–32 px semibold, tight tracking | every page `h1` |
| Section title | 17–20 px semibold | card headers |
| Body | 14–15 px | tables, forms |
| Secondary | 13 px neutral-500 | hints, column headers |
| Caption | 12–12.5 px | stat hints |
Money uses tabular numerals and `whitespace-nowrap`; it never wraps.

## Status colours (`utils/statusTone.js`, `invoiceTone`)
| State | Tone |
|---|---|
| Paid | green |
| Partial | amber |
| Unpaid, not yet due / pending | grey |
| Overdue, failed, bounced, returned | red |
| Cancelled / voided | grey, struck through |
Red is kept for things that need action today. Customer balances are plain amounts with "Owes you" or "credit", never "Dr"/"Cr" outside the POS.

## Controls
- Underline tabs (`TabNavigation`) switch views; segmented controls choose an option. On phones, long tab strips and segmented controls become one native picker (`PhonePicker`).
- One primary button per page. Exports sit in one menu (`OverflowMenu`). Row actions: one labelled button for the main act (Collect, Pay), the rest in a row menu (`RowMenu`).
- Back: pages reached from the sidebar have no back arrow. Detail and editor pages show one labelled link ("Back to quotations"); the top-bar arrow shows only where the page has none.

## Tables
- Key figures first (`StatStrip`), then one card holding tabs, filters and the table (`ModernTable` `header`).
- Low-priority columns hide by breakpoint (`hideBelow`), so no table scrolls sideways from 1024 px up. Phones use stacked rows.
- Names and invoice numbers stay on one line, cut with an ellipsis, full text on hover.

## Dates
Screens show "25 Dec 2026". Business PDFs keep dd-MM-yyyy, the UAE standard on printed documents.

## Navigation
Sidebar groups by task: Sell, Get paid, Buy and spend, Customers and suppliers, Stock and routes, Reports, Documents, Company.
