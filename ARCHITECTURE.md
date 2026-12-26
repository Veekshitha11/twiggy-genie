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
