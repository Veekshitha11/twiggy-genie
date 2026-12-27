# Twiggy Genie

A food ordering project for MCP clients and the Genie web app. The web app and eight MCP tools share a PostgreSQL catalog, personalized safety checks and simulated checkout.

## Run locally

Use Node.js 22.18 or newer in the Node 22 line and npm. From the project root run:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. Vite refreshes frontend edits. Restart the process after editing the server or data. Set PORT to change the port.

## Checks

- `npm test` runs the API, safety, commerce and MCP tests without hosted credentials.
- `npm run build` compiles the web app into dist.
- `npm start` serves the compiled app and API. Stop the dev server first.

See [architecture](ARCHITECTURE.md) and the [dataset notes](data/README.md). The test suite uses disposable local PostgreSQL. To use accounts and MCP, configure Supabase and run the setup commands below.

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

Evaluation accounts have no login password. The public evaluation route is intended for the challenge environment.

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

## MCP client setup

After setting up .env, run the following once for a new database.

```powershell
npm run db:seed
npm run db:auth
node --env-file=.env server/migrate-orders.js
npm run dev
```

In a second PowerShell terminal, create a fresh evaluation profile and list tools using Streamable HTTP.

```powershell
$base = 'http://127.0.0.1:3000'
$profile = @{city='Bengaluru';diet='veg';allergens=@('peanut');budget=500} | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $profile
$headers = @{Authorization="Bearer $($session.token)";Accept='application/json, text/event-stream'}
$body = '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
$reply = Invoke-RestMethod -Method Post -Uri "$base/mcp" -Headers $headers -ContentType 'application/json' -Body $body
$reply.result.tools.name
```

For MCP Inspector or another client, select Streamable HTTP, use http://127.0.0.1:3000/mcp and supply Authorization with the value Bearer followed by a space and the token. Keep tokens out of URLs, logs and Git. Tokens expire after 24 hours or on logout. When deployed, replace the base URL with the public HTTPS origin. This server uses bearer authentication, not interactive OAuth.

| Tool | Arguments and behaviour |
| --- | --- |
| search_restaurants | Optional q, cuisine, veg, max_price, min_rating, max_eta, min_spice and max_spice |
| get_menu | restaurant_id such as R001 and the same optional filters |
| add_to_cart | dish_id such as D0001, optional quantity (default 1), mode add or set. Set quantity to 0 with mode set to remove. |
| view_cart | Empty object |
| preview_order | Empty object. Show the cart and wait for approval. |
| place_order | confirmation_id. If placed is false, obtain a second approval and submit the new ID. |
| track_order | order_id from a placed order |
| cancel_order | order_id during the cancellation window |

Use `node --test tests/mcp.test.js` for a full two-client SDK run. Optionally set TWIGGY_INSPECTOR_CLI to the absolute path of the Inspector CLI JavaScript entry point to include Inspector discovery and a menu check. This was verified with the bundled @modelcontextprotocol/inspector/cli/build/cli.js entry point from version 1.0.10 on an isolated test database.

## Try Ask Genie

Sign in after running the database setup, including npm run db:orders. Open Ask Genie in your saved city. Try “spicy veg under ₹300”, then “make it two”. Check the quantities, total and ETA before approving. Orders are simulated. Ask to track the order or cancel within the cancellation window. Voice input and read-aloud depend on browser support.

To enable Gemini, set GEMINI_API_KEY and GEMINI_MODEL=gemini-2.5-flash-lite in the private .env file and restart the server. Gemini receives the message for intent extraction. Avoid including personal details. The chat shows which parser handled a turn. Missing credentials, unavailable service or unusable model output can trigger local parsing. Confirmation stays under server control.

## Evaluation

Run npm run eval for local parsing or npm run eval:gemini for a live run that can consume quota. Both use disposable PGlite data. Each line reports a case or the aggregate. The first-turn checks cover previews, clarifications and refusals. They do not measure completed orders. Run npm test for confirmation and checkout tests.

The [first Gemini-enabled run](gemini-results.ndjson) passed 35 of 40 cases across 13 distinct prompts, with zero detected constraint violations, 3.125 tool calls and 492 ms per turn on average. Gemini supplied 12 accepted parses and local fallback supplied 28. Reported usage was 2,238 input and 666 output tokens. The estimate of $0.00049 uses $0.10 and $0.40 per million tokens respectively from [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing). This excludes unreported usage and may differ from billing.

Cases 5, 15 and 29 requested unavailable biryani combinations in Pune or Delhi. Cases 20 and 34 requested desserts in Mumbai or Hyderabad without a matching cuisine. The rubric counts these misses as failures. Case 5 did not reach high-value checkout. The automated tests exercise that path separately.

## Deploy manually

Use a single persistent Node service with HTTPS and streaming enabled. Build with npm ci --include=dev followed by npm run build and start with npm start. Alternatively build the supplied Dockerfile with docker build -t twiggy-genie . and use the resulting image.

Set PGHOST, PGUSER, PGPASSWORD, NODE_ENV=production and optional Gemini settings in the host secret manager. Use the platform PORT or default 3000. Keep .env out of Git and the image. Prepare the target database once using the setup instructions above. Check /api/health for process health and /api/catalog/summary for database connectivity. Verify sign-in, a preview and authenticated /mcp discovery over HTTPS before sharing the URL.

## Groq voice and chat

Create a server key at [Groq Console](https://console.groq.com/keys). Set GROQ_API_KEY in the ignored .env file or deployment secret manager. GROQ_WHISPER_MODEL defaults to whisper-large-v3-turbo and GROQ_MODEL defaults to openai/gpt-oss-20b. Restart the server after changing settings. Use localhost or HTTPS for microphone access.

On supported browsers, tap the mic once to record and again to transcribe. After 20 seconds it stops automatically. The authenticated /api/voice route forwards up to 4 MB of audio in memory to Groq. Closing or resetting the panel cancels capture. Review the draft before sending. Without a Groq key, supported browsers use browser dictation.

The chat service uses Gemini first, then Groq for unavailable or invalid model output, then local parsing. Each provider has its own quota cooldown. Only the user message and intent instructions go to the language models. Cart and checkout tools remain server-controlled. The standalone eval:gemini command still measures Gemini and local fallback in isolation.
