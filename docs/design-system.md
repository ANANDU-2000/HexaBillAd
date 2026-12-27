# HexaBill design system (Product Experience 2.0)

## Reference lock (retrieved with Refero, Dec 27 2026)
Only these were looked at; nothing else is claimed.
- **Qonto style** (`9f374b58-ee19-496c-baf1-c3a3b137a6e1`): near-black text on white, soft grey (#f5f5f5) panels, 8 px radius actions, 24 px card radius, 8 px spacing grid, hierarchy by size and weight, colour only for status.
- **Runey invoice payment flow** (flow 11706): review invoice, add payment in a side drawer (amount, date, method, totals), status turns Paid, then a settled view with history.
- **iOS grouped settings** (screen search "settings grouped list rows", iOS): Vinyls settings (`832af722…`), Airbnb account settings (`9f95a956…`), Asos settings (`72567ecb…`). Grouped rows with a left icon, label, optional one-line value, right chevron, hairline dividers.

Mercury and Basedash styles were named in the brief but not retrieved this round.

## Rules
- Canvas `#F2F2F7`, white cards, radius 16 to 24 px, no card shadow or border.
- Text near-black `#1d1d1f`, secondary `#6e6e73`. Inter. Large titles 26/30/34 px.
- One colour per business area for icon tiles (blue sales nav, green money in, pink expenses, teal purchases, orange alerts, indigo profit and VAT, purple customers).
- Status: green paid, amber pending, red overdue or destructive only. Export and other neutral actions are grey, never red.
- Buttons: primary blue, secondary grey fill, tinted (blue-50, amber-50, green-50) for status actions. Min height 40 px (44 px on touch).
- Card buttons with a title and hint wrap normally; short buttons never break their label.
- Phones are not shrunk desktops: settings use grouped rows that open one section at a time; list filters fold behind a Filters button; actions wrap under the title.
- POS and the Dashboard top cards are locked (owner approved).
