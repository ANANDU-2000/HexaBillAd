# Final report — round 10 (27 Dec 2026)

Branch `feat/hexabill-product-experience-2`, pushed. Not merged, not deployed, no database changes. POS look and Dashboard top cards unchanged as approved.

## Where it stands
- 52 scored screens: 2 at 9 (Sales ledger, Worksheet), 39 at 8, 11 at 7. Average 7.8. None is approved until the owner says so.
- Gallery: "HexaBill before and after" artifact, every screen desktop and phone, before beside after, with score, changes and what is left.
- Checks: 509 tests pass, build passes, eslint 0 errors, layout sweep 258 checks clean.

## Done in round 10
- Sales ledger rebuilt: figures first, 8 columns, one-line names and totals, Collect button plus row menu, Overdue filter, export menu, sortable date.
- Worksheet rebuilt: period in the header, net strip with plain explanation, money in and money out panels, cash flow bars.
- Sidebar: Customers and suppliers have their own group.
- One back control per page.
- Optional sounds, off by default, set per device.
- Customer balances read "Owes you" and plain amounts, no Dr, no red.
- No sideways table scroll from 1024 px up on the five pages that had it.
- Docs: design-decisions.md, motion-and-feedback.md, responsive-audit.md, quality-matrix.md.

## What stops the rest reaching 9 (needs a decision)
1. Repeated row buttons (Print, PDF, Edit price) on list pages: replace with row selection and a bulk bar.
2. Long forms (Settings, Daily close, Quotation editor): split into steps.
3. Platform pages: move to the company shell header.
4. Email, SMS and WhatsApp alerts: need server work first.

---

# Product Experience 2.0: report (rounds 1 to 3)

Branch `feat/hexabill-product-experience-2`, started from `feature/native-apps`. Not merged, not deployed, no database or API changes.

## Done
1. Fixed every phone overlap in the owner's `problems-phone.png`: assistant cards, Outstanding bills header, Platform Settings tabs, Company detail header.
2. Unknown addresses show Page Not Found, not Server Error.
3. Settings (company and platform) use iOS grouped rows on phones and open one section at a time.
4. List pages fold their filter chips behind one Filters button on phones.
5. Removed the Settings "Export Settings" button, which had no action.
6. Docs: `route-inventory.md`, `issues.md`, `../design-system.md` (with the Refero reference lock).
7. Round 2: thousands separators on every amount; Reports dates, chart axes and expense share bars; Add product folds optional fields; Add customer type fits; New return Back button sized for touch.

8. Round 3: VAT report and Daily close calmer on desktop; quotation letter text and agreement first party fold away; Help and Route map show a message when a search finds nothing.

## Dialog and empty-state check (round 3)
A second script (`dialogs.mjs`) opened every Add, New, Bulk, Import, Record, Collect and Upload dialog it found on all 43 company pages, at desktop (1440) and phone (390), without submitting anything. 18 dialogs on 14 pages, 28 openings in all: no dialog wider than the screen, none taller without scrolling, no clipped or off-screen controls, no script errors. It also typed a search that matches nothing on 45 page and size pairs: every list showed an empty message except Help and Route map (phone), both fixed and checked again. Screenshots: `build-clarity/pe2/dialogs/`.

## Screen-size sweep (round 2)
A Playwright script (`sweep.mjs`) loaded every page at the 9 sizes in the brief (1440×900, 1366×768, 1280×800, 1024×768, 820×1180, 768×1024, 430×932, 390×844, 375×812) and checked for sideways scroll, clipped or squeezed buttons, buttons past the screen edge, and script errors.
- Company pages: 43 pages × 9 sizes = 387 checks. One fault found (New return Back button), fixed.
- SuperAdmin pages: 11 pages × 9 sizes = 99 checks. No faults.
- It checks first-load states only; dialogs, dropdowns and empty or error states were checked by hand on the pages above, not everywhere.

POS and the Dashboard top cards were not touched.

## Checks (run locally)
- `npm test`: 506 pass, 0 fail.
- `vite build`: OK.
- ESLint on changed files: 0 errors (warnings only).
- Screenshots at 390 px phone, plus 768 px tablet and 1280 px desktop for the settings pages. No sideways scroll on any captured page.
- Before and after pictures: `/mnt/project-files/hexabill/build-clarity/pe2/compare/`.

## Not done yet
- SuperAdmin `/api/settings` still returns 500 (backend; left on purpose).
- The scripts check layout faults, not taste: pages the owner has not reviewed may still want visual changes.
- Mercury and Basedash references were not retrieved.
