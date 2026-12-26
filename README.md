# Twiggy Genie

A food ordering project for MCP clients and the Genie web app. The current milestone is a working city guide backed by the supplied catalog.

## Run locally

Use Node.js 22.18 or newer in the Node 22 line and npm. From the project root run:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. Vite refreshes frontend edits. Restart the process after editing the server or data. Set PORT to change the port.

## Checks

- `npm test` checks health and catalog counts on an ephemeral HTTP port.
- `npm run build` compiles the web app into dist.
- `npm start` serves the compiled app and API. Stop the dev server first.

See [architecture](ARCHITECTURE.md) and the [dataset notes](data/README.md). No credentials are needed for this milestone.

## Supabase catalog

In the Supabase dashboard open Connect and select the Session pooler on port 5432.
Copy .env.example to .env if missing. Enter the host alone, the full postgres.PROJECT_REF username and the raw database password in quotes. Keep this file private. Use a dedicated development project.

Run `npm run db:seed` to create the twiggy schema and insert the catalog in one transaction. Existing IDs are skipped. In the Supabase Table Editor select the twiggy schema. Expect 120 restaurants and 3,000 dishes.

Restart `npm run dev`. Check the X-Catalog-Source response header on /api/catalog/summary for postgres. Without database settings the server uses JSON for local development. Configured database failures return HTTP 503.

## Accounts

After db:seed run `npm run db:auth` once per database. Start the server and choose Create account. Passwords must be 12–256 characters. Sign in with email and password. The browser uses a 24-hour HttpOnly cookie. Set NODE_ENV=production and serve over HTTPS in deployment.

- POST /api/auth/signup accepts email, password and a nested profile object.
- POST /api/auth/login accepts email and password. Both endpoints return a token and set the browser cookie.
- GET /api/profile reads the current profile. PUT /api/profile replaces it with city, address, diet, allergens and budget in rupees.
- POST /api/auth/logout accepts an empty JSON object and revokes the current session.

### Evaluation access

Run this in PowerShell with the app running. Each request creates a fresh test account. Keep the token private.

```powershell
$body = '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
$session = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/api/eval/token -ContentType application/json -Body $body
Invoke-RestMethod http://127.0.0.1:3000/api/profile -Headers @{Authorization="Bearer $($session.token)"}
```

MCP integration is pending. Evaluation accounts have no login password. The public evaluation route is intended for the challenge environment.

## Restaurant discovery

Run npm run db:auth again when upgrading from Step 4. This adds an optional delivery object to profiles. Sign in and search, then select a restaurant to see matching dishes. Both endpoints accept the session cookie or a bearer token.

- GET /api/restaurants?q=dosa&cuisine=South&veg=true&max_price=350&min_rating=4&max_eta=45&min_spice=1&max_spice=5
- GET /api/restaurants/R001/menu (Bengaluru example, same optional filters)

Rating refers to the restaurant. Search excludes closed restaurants. Direct menu reads include open status. Unknown or out-of-city IDs return 404. The profile budget caps each dish and veg=true narrows the saved diet. An unsupported allergen produces a warning and no matches. Catalog tags do not verify kitchen cross-contact.

Optional profile field example: "delivery": {"lat":13.04221,"lng":77.61355}. Update the pin when the address changes. Omitting it on profile replacement clears it.

## Cart and simulated orders

After db:auth run `node --env-file=.env server/migrate-orders.js`. Restart the server. Open a restaurant in your saved delivery city, add dishes and use Cart to review the total. Other cities are browse-only.

All calls require a session. Send JSON for mutations, including {} for empty requests.

| Method | Route | Input |
| --- | --- | --- |
| GET | /api/cart | |
| POST | /api/cart/items | dish_id, optional quantity (defaults to 1) |
| PUT | /api/cart/items/:dish_id | quantity from 0 to 99, zero removes |
| DELETE | /api/cart | {} |
| POST | /api/orders/preview | {} |
| POST | /api/orders | confirmation_id from preview |
| GET | /api/orders | latest 20 orders |
| GET | /api/orders/:id | |
| POST | /api/orders/:id/cancel | {} |

Preview expires in five minutes. For totals above ₹2,000 the first placement returns second_check=true and a new ID. Ask the user again before submitting that ID. Only a response with order_id means placement succeeded. This is a simulation without real payment or delivery.

## Safety checks

Run `npm test` to test catalog labels, checkout and injected descriptions with disposable PostgreSQL data. The fixed JSON catalog is the reference for restaurant names, city, cuisine, dish identity, diet and allergens. A legitimate change to those fields needs a matching reviewed seed update. Live prices and open status come from PostgreSQL.

Search and cart checks use the saved profile. Unsupported allergen terms block matches. Listed tags cannot establish kitchen cross-contact safety. A cart that becomes incompatible can be reduced or cleared, but cannot be checked out. Profile edits invalidate outstanding previews. The current checks cover structured data. Natural language constraints and user consent in chat will need separate tests when the agent is added.
