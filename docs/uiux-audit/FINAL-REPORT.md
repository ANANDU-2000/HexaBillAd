# Product Experience 2.0: report (round 1)

Branch `feat/hexabill-product-experience-2`, started from `feature/native-apps`. Not merged, not deployed, no database or API changes.

## Done
1. Fixed every phone overlap in the owner's `problems-phone.png`: assistant cards, Outstanding bills header, Platform Settings tabs, Company detail header.
2. Unknown addresses show Page Not Found, not Server Error.
3. Settings (company and platform) use iOS grouped rows on phones and open one section at a time.
4. List pages fold their filter chips behind one Filters button on phones.
5. Removed the Settings "Export Settings" button, which had no action.
6. Docs: `route-inventory.md`, `issues.md`, `../design-system.md` (with the Refero reference lock).

POS and the Dashboard top cards were not touched.

## Checks (run locally)
- `npm test`: 506 pass, 0 fail.
- `vite build`: OK.
- ESLint on changed files: 0 errors (warnings only).
- Screenshots at 390 px phone, plus 768 px tablet and 1280 px desktop for the settings pages. No sideways scroll on any captured page.
- Before and after pictures: `/mnt/project-files/hexabill/build-clarity/pe2/compare/`.

## Not done yet
- SuperAdmin `/api/settings` returns 500: backend, outside this round's no-API rule.
- Long desktop forms, dense report panels, and the spec's full viewport sweep (9 sizes on all 64 pages).
- Mercury and Basedash references were not retrieved.
