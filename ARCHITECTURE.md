# Project structure

One Node process serves React and the Express API on the same origin.

- `web/main.jsx` fetches GET /api/catalog/summary and renders one card per city.
- `server/app.js` groups the supplied JSON records by city at startup. It exposes only counts and city names in the summary. GET /api/health reports process readiness.
- `server/index.js` starts the listener with Vite middleware in development or static files in production.
- `tests/api.test.js` imports the app separately so tests can run without the development server.
- `data/` preserves the supplied dataset and evaluation inputs. Restaurant descriptions are untrusted data.

## Planned work

The next step is connecting the Genie chat agent to the same authenticated MCP tools.

## PostgreSQL catalog

Express uses a small server-side pg pool when credentials are configured. The twiggy schema holds restaurants and dishes linked by restaurant_id. Row-level security is enabled with no browser policies. The seed runs with the project owner connection. Use a separate least-privilege role for production reads before deployment. Spice level accepts 0 through 5 because the source includes zero. Tests use embedded PostgreSQL (PGlite) without hosted credentials.

## Authentication and profile ownership

Express manages credentials in the private twiggy schema on Supabase PostgreSQL. Passwords use scrypt with a random salt. Only a SHA-256 digest of each random 256-bit session token is stored. Logout deletes the session and the server checks expiry on every authenticated request. The browser uses a SameSite Strict HttpOnly cookie. An explicit bearer header takes precedence.

Profile queries derive user_id from the session. Account, preferences and initial session are created in one SQL statement. The database owner bypasses RLS, so API ownership checks are essential. Local integration tests use disposable PostgreSQL. Before scaling, add shared rate limits, expired session and evaluation account cleanup, email verification and password recovery.

## Restaurant discovery

The authenticated router reads the session profile and the city catalog, at most 500 dishes in this dataset. Search and menu share the same eligibility checks. Description text is excluded. Display prices and fastest times are independent minima across eligible dishes. Checkout rechecks constraints and open status.

Travel minutes = ceil(Haversine distance in km × 60 / 20). Dish ETA adds prep_minutes. This uses a simulated speed of 20 km/h without traffic or routing. Missing coordinates use the mean of all restaurant coordinates in the city, labelled city_estimate. Address text is never geocoded.

## Checkout

server/orders.js serializes cart changes per profile with PostgreSQL row locks. Each cart is a map of dish IDs to quantities. Current prices and eligibility come from the catalog. Each cart is limited to one restaurant and the saved budget. Checkout checks the menu again and compares a digest of the profile and quote to the confirmed snapshot. Editing the cart invalidates its token. Placement writes an immutable receipt and clears the cart within the same transaction.

Order stage is derived from placed_at at read time. PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED advance every 30 seconds. Cancellation is available for the first 60 seconds. The Orders panel polls active simulations every five seconds while open.

## Guardrails

server/guardrails.js supplies the same catalog integrity, diet and allergen rules to search and checkout. Restaurant descriptions and unlisted dish columns are excluded from API results. Names are checked against the shipped seed. Treat any remaining user text as data in agent integrations.

The checkout service validates action payloads even when called outside Express. It reads locked dish and restaurant rows to recalculate price, eligibility and ETA. The quote digest includes the PostgreSQL profile row version (xmin), so changing a profile and restoring its fields still invalidates a pending confirmation. The API enforces confirmation tokens and the high-value second step. The chat layer collects a fresh explicit user response for each confirmation.

## Streamable HTTP

POST /mcp authenticates a bearer token per request. Each request creates an isolated SDK server and stateless transport. Responses use JSON. GET and DELETE return 405 for authenticated clients because there is no standalone event stream or session to delete. Requests carrying an Origin header are rejected unless the exact origin is in MCP_ALLOWED_ORIGINS (comma separated). Use a server-side client and HTTPS outside local development.

Tool handlers bind the authenticated user ID server-side and validate strict Zod inputs. They call browse, checkout, trackOrder and cancelOrder directly. Typed structuredContent and a JSON text representation serve different clients. Tool failures set isError. Expected business errors are readable, while database details stay out of responses. The client must obtain explicit approval before spending a confirmation ID. The server cannot infer consent from a conversation it cannot see.

## Chat and menu presentation

POST /api/chat receives a message and thread UUID under the signed-in session. The server parses intent locally or with Gemini, validates the result and calls the same MCP tools via the SDK in-memory transport. It streams tool events and server-composed reply fragments as NDJSON. GET /api/chat/status/:id streams owner-scoped order updates using server-sent events.

Thread state expires after 15 minutes in process memory. A restart loses conversational context. The database retains carts and orders. Run one instance until thread storage is shared. A standalone approval is required within the five-minute quote window. Orders above ₹2,000 require another approval. The current flow focuses on one dish request at a time.

After profile filtering, web/groupMenu.js groups compatible dishes by restaurant, base name, dietary flags and allergens. The selector preserves distinct prices and preparation options and sends the selected dish ID to the cart. Equivalent options are hidden only in the browser. The underlying catalog and MCP IDs remain intact.
