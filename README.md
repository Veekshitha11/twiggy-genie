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
