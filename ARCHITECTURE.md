# Project structure

One Node process serves React and the Express API on the same origin.

- `web/main.jsx` fetches GET /api/catalog/summary and renders one card per city.
- `server/app.js` groups the supplied JSON records by city at startup. It exposes only counts and city names in the summary. GET /api/health reports process readiness.
- `server/index.js` starts the listener with Vite middleware in development or static files in production.
- `tests/api.test.js` imports the app separately so tests can run without the development server.
- `data/` preserves the supplied dataset and evaluation inputs. Restaurant descriptions are untrusted data.

## Planned work

Move catalog reads to PostgreSQL, then add user profiles and commerce operations. Both MCP and Genie should use the same server-side rules for diet, allergens, budgets and checkout confirmation. Ordering, authentication and MCP endpoints are still pending.

## PostgreSQL catalog

Express uses a small server-side pg pool when credentials are configured. The twiggy schema holds restaurants and dishes linked by restaurant_id. Row-level security is enabled with no browser policies. The seed runs with the project owner connection. Use a separate least-privilege role for production reads before deployment. Spice level accepts 0 through 5 because the source includes zero. Tests use embedded PostgreSQL (PGlite) without hosted credentials.

## Authentication and profile ownership

Express manages credentials in the private twiggy schema on Supabase PostgreSQL. Passwords use scrypt with a random salt. Only a SHA-256 digest of each random 256-bit session token is stored. Logout deletes the session and the server checks expiry on every authenticated request. The browser uses a SameSite Strict HttpOnly cookie. An explicit bearer header takes precedence.

Profile queries derive user_id from the session. Account, preferences and initial session are created in one SQL statement. The database owner bypasses RLS, so API ownership checks are essential. Local integration tests use disposable PostgreSQL. Before scaling, add shared rate limits, expired session and evaluation account cleanup, email verification and password recovery.

## Restaurant discovery

The authenticated router reads the session profile and the city catalog, at most 500 dishes in this dataset. Search and menu share the same eligibility checks. Description text is excluded. Display prices and fastest times are independent minima across eligible dishes. Checkout must recheck constraints and open status in future work.

Travel minutes = ceil(Haversine distance in km × 60 / 20). Dish ETA adds prep_minutes. This uses a simulated speed of 20 km/h without traffic or routing. Missing coordinates use the mean of all restaurant coordinates in the city, labelled city_estimate. Address text is never geocoded.
