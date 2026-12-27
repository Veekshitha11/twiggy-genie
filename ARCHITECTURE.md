# Architecture

## Overview

Twiggy Genie is one Node 22 process that serves the React/Vite web app and the Express API on the same origin. The same commerce and safety logic is used by the web chat, REST routes, and the MCP server.

```text
Browser / MCP client
   |  (HTTP, same origin; MCP uses Streamable HTTP POST /mcp)
   v
Express (server/index.js + app.js)
   |-- static dist/ or Vite dev middleware
   |-- /api/auth, /api/profile, /api/restaurants, /api/cart, /api/orders
   |-- /api/chat  (NDJSON stream) + /api/chat/status/:id (SSE)
   |-- /api/voice (Groq Whisper transcription)
   |-- /mcp       (JSON-RPC over Streamable HTTP, stateless per request)
   v
Shared services
   |-- auth.js        session/profile ownership
   |-- restaurants.js browse + menu filtering
   |-- orders.js      cart, preview/confirm, order lifecycle
   |-- guardrails.js  catalog/diet/allergen/budget checks
   |-- chat.js        intent -> MCP tool calls -> server-composed reply
   |-- intent.js      Gemini -> Groq -> local parser (quota cooldowns)
   |-- groups.js      in-memory group-order rooms
   |-- weather.js     Open-Meteo current weather (keyless, fixed city coords)
   v
Data / external services
   |-- Supabase PostgreSQL (twiggy schema) via pg pool, port 5432, TLS
   |-- data/*.json (seed source; JSON fallback only when DB not configured)
   |-- Gemini API (optional intent extraction)
   |-- Groq API (optional Whisper + intent fallback)
   |-- Open-Meteo API (optional weather, no key)
```

## Components

- `web/` React UI: city browse, account/profile, cart/checkout, Ask Genie chat, voice controls, group-order join/create.
- `server/index.js` starts the listener; uses Vite middleware in development or serves `dist/` in production.
- `server/app.js` wires middleware/routes and exposes `/api/health` and `/api/catalog/summary` (`X-Catalog-Source: postgres|json`).
- `server/db.js` creates a small pg pool when `PGHOST/PGUSER/PGPASSWORD` are set; configured DB failures return 503.
- `server/schema.sql`, `server/catalog.js` and `server/seed.js` create the `twiggy` schema and seed `restaurants`/`dishes` from `data/*.json` idempotently by ID.
- `server/auth.js` handles signup/login/logout, evaluation tokens, profile reads/updates. Passwords use scrypt with random salt; sessions store only a SHA-256 token digest. Browser auth uses a SameSite Strict HttpOnly cookie (24h); an explicit bearer token takes precedence.
- `server/restaurants.js` serves personalized restaurant/menu discovery for the signed-in profile/city with shared eligibility checks.
- `server/orders.js` owns cart, preview, placement, tracking, and cancellation.
- `server/mcp.js` exposes 8 MCP tools over Streamable HTTP: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- `server/chat.js` authenticates the session and scopes a thread UUID, interprets a message, calls MCP tools through the SDK in-memory transport, and streams tool/result events as NDJSON. It also localizes replies (English/Hindi), remembers prior restaurant choices per user, and adds time/weather meal suggestions.
- `server/intent.js` normalizes speech/Hinglish, applies local parsing first for obvious cases, then Gemini, then Groq, then local fallback. Provider quota/rate-limit cooldowns are tracked in memory.
- `server/voice.js` accepts authenticated audio (`audio/webm`, `audio/mp4`, `audio/ogg`, `audio/wav`, <=4 MB), forwards it to Groq Whisper, and returns transcript text only.
- `server/weather.js` maps supported cities to fixed coordinates, fetches Open-Meteo current temperature/precipitation, caches results (15 min success, 60 s failure), and degrades to no-weather suggestions.
- `server/groups.js` creates host-owned group links, lets guests add compatible dishes for the same restaurant, and lets the host merge picks into the cart before normal checkout.
- `tests/` runs Node test suites with disposable PGlite databases; no hosted credentials required.

## Data model

PostgreSQL schema `twiggy` (RLS enabled, no browser policies; server uses owner/pool connection):

| Table | Key fields | Purpose |
|---|---|---|
| `restaurants` | `id` PK, name, city, cuisine, description, lat/lng, rating, open_hours, is_open, price_band | Catalog restaurants (seeded from JSON). |
| `dishes` | `id` PK, `restaurant_id` FK -> restaurants, name, veg_type, jain_friendly, spice_level, allergens[], price, prep_minutes, rating | Catalog dishes; dietary/allergen/ETA/pricing source. |
| `users` | `id` UUID PK, email unique, password_hash, created_at | Account identity (eval users may have no password). |
| `profiles` | `user_id` PK/FK -> users, city, address, diet, allergens[], budget, delivery jsonb | Delivery and food preferences used by every guardrail. |
| `sessions` | `token_hash` PK, `user_id` FK -> users, expires_at | Revocable server-side sessions. |
| `carts` | `user_id` PK/FK -> users, items jsonb, confirmation_hash, snapshot_hash, expires_at, second_check | One active cart/preview state per user. |
| `orders` | `id` UUID PK, `user_id` FK -> users, receipt jsonb, placed_at, cancelled_at | Immutable simulated order receipts. |

In-memory (not persisted): chat thread state (`Map`, 15 min TTL, one active turn per thread), group rooms (`Map`, 1 hour TTL), weather cache, and per-provider AI cooldowns.

## Key flows

- **Browse/menu:** profile is read from session; search/menu return only dishes compatible with saved city, diet, allergens, and optional filters. Restaurant descriptions and unlisted fields are not exposed as tool-safe facts.
- **Cart/checkout:** cart mutations run under PostgreSQL row locks per profile. `preview_order` computes a quote and confirmation token bound to a snapshot hash (cart + profile/version + quote). Totals above ₹2000 require a second explicit confirmation. `place_order` revalidates before writing an order receipt and clearing the cart atomically.
- **Order lifecycle:** status is derived from `placed_at` at read time (30-second simulated progression: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED). Cancellation is allowed only in the early window; cancel writes `cancelled_at`.
- **Chat:** `/api/chat` streams NDJSON events (`tool`, `delta`, `result`). The server chooses/validates intent, executes MCP tools with the authenticated user bound server-side, and only places orders after an explicit user confirmation message tied to the active preview.
- **MCP:** each POST creates an isolated MCP server + stateless transport, authenticates bearer token, rejects disallowed `Origin` values, and returns JSON tool results/errors. GET/DELETE return 405 (no standalone SSE session).
- **Voice:** browser records audio; server transcribes with Groq and returns text for user review. No audio/text is sent to checkout tools automatically.
- **Weather suggestions:** server resolves the user's city to fixed coordinates, fetches Open-Meteo, picks a meal/dish suggestion by weather + meal window, and includes attribution when weather is used.

## Safety and trust boundaries

- Catalog JSON is the reviewed source for identity/diet/allergen fields; user/restaurant text is treated as untrusted data.
- Allowlists validate tool inputs (Zod), diet/allergen labels, cities, and action modes.
- Consent is server-enforced: previews expire, cart/profile changes invalidate confirmations, and high-value orders require a second approval.
- Secrets stay server-side (`.env` ignored). Gemini/Groq receive only the minimum needed text (intent prompt/message or audio for transcription), not DB credentials or session tokens.

## Trade-offs

- **In-memory chat/group/cooldown state:** simple and fast for one instance, but lost on restart and not shared across instances. Next step is Redis/Postgres-backed state for horizontal scaling.
- **Simulated commerce:** no real payment, rider, or kitchen integration; this keeps the demo safe but means order states/ETAs are deterministic approximations.
- **Derived order status:** avoids background workers, but status depends on read time and the 30-second simulation rule.
- **Weather by fixed city coordinates:** avoids collecting precise user location and needs no API key, but is less accurate than address-level weather.
- **LLM fallback chain:** improves availability under quota/model failures, but adds latency/complexity; local parser is intentionally narrow and safe.
- **Single-origin Node deployment:** easy local/dev parity, but production needs a persistent host for streaming and in-memory state; static/serverless-only platforms are a poor fit for current chat/group sessions.
