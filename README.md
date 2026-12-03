# Aggie Ale & Games — Back Office (V2)

Game checkout, inventory, orders and missing-piece tracking for the bar tablet. A static page plus one Netlify Function; data lives in Netlify Blobs (no other accounts needed).

| Path | What it is |
| --- | --- |
| `public/index.html` | The whole app: sign-in, Dashboard, Checkout, Library and Problems, Inventory and Orders, Count, Reports, Admin |
| `netlify/functions/api.mjs` | The one API endpoint (`/api`). One read and one conditional write per change, so devices never overwrite each other |
| `netlify/functions/lib/core.mjs` | All business rules (roles, checkout, orders, problem reports, reports) |
| `netlify/functions/lib/seed.mjs` | A month of fake sample data and the demo staff |
| `test/` | `npm test` runs 26 end-to-end API tests on a local Blobs server; `npm run dev` serves the site at http://localhost:8888 |

## Deploy

Netlify → Add new project → Import from GitHub → this repo. No build command; publish directory and functions come from `netlify.toml`. The first visit creates the sample data.

## Demo sign-ins (sample data only — change them in Admin before real use)

Owners 1101–1105 (Blake, Garrett, Eka, Jordyn, Yash) · Shift leads 2201 Maria, 2202 Devon · Staff 3301–3305 (Priya, Jake, Hannah, Luis, Ava).

## Who can do what

| Task | Staff | Shift lead | Owner |
| --- | --- | --- | --- |
| Check games out and in, report missing pieces, mark searching or found, log waste, receive a delivery that was ordered | Yes | Yes | Yes |
| Record orders, change or cancel them, receive stock with no order, fix/substitute/order parts/retire games, undo a checkout, run a count | | Yes | Yes |
| Reports, spreadsheet download, items, games, staff and photos, settings, reset data | | | Yes |

## What it stores

A guest's first name, table and whether an ID or card is held. Never ID numbers, card numbers, phone numbers or emails. PINs are stored only as salted hashes; sign-in tokens only as hashes.
