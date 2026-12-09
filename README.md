# Snip: a URL shortener on Cloudflare's edge

Snip turns long URLs into short links and records every click by day and by country. The whole app (static site, API and redirects) is a single **Cloudflare Worker** backed by a **D1** SQL database. It runs in Cloudflare's data centers worldwide and fits within the free tier.

**Live demo:** `https://snip.<your-subdomain>.workers.dev` *(replace after deploy)*

## Architecture

```
                ┌──────────────── Cloudflare edge (300+ cities) ────────────────┐
                │                                                               │
  browser ────▶ │  /, /app.js, /style.css ──▶ Static Assets (web/)              │
                │                                                               │
                │  POST /api/links ───────┐                                     │
                │  GET  /api/links/:code/stats ──▶ Worker (src/index.ts) ──▶ D1 │
                │  GET  /r/:code ─────────┘        rate limiter                 │
                └───────────────────────────────────────────────────────────────┘
```

| Route | What it does |
|---|---|
| `POST /api/links` | Validates the URL, applies a per-IP rate limit (10 per minute), and inserts the link with `ON CONFLICT DO NOTHING`, so codes and aliases never collide |
| `GET /r/:code` | Increments the counter and reads the URL in **one** atomic `UPDATE … RETURNING`, then returns a 302 |
| `GET /api/links/:code/stats` | Returns the link, 30 days of clicks and the top countries from **one** batched round trip |

### Schema (D1 / SQLite)

```sql
links          (code PK, url, created_at, clicks)
daily_clicks   (code, day,     count)  PK (code, day)
country_clicks (code, country, count)  PK (code, country)
```

See [`migrations/0001_init.sql`](migrations/0001_init.sql).

## Design decisions

- **Redirects never wait for analytics.** The day and country counters are written with `ctx.waitUntil()` *after* the 302 has been sent.
- **Atomic counters.** Upserts of the form `INSERT … ON CONFLICT DO UPDATE SET count = count + 1` stay correct under concurrent clicks.
- **Privacy.** Country comes from Cloudflare's `request.cf.country`. IP addresses are never stored; the IP is only used as the rate-limit key.
- **Safety.** Only `http`/`https` targets are allowed (`javascript:` and `data:` are rejected), URLs are capped at 2,048 characters, some aliases are reserved, and link creation is rate-limited.
- **No build step for the frontend.** It's plain HTML, CSS and JS in `web/`, served as static assets.

## Run it yourself

Requirements: Node 20+ and a free Cloudflare account.

```bash
npm install
npm test                          # unit tests for validation and code generation
npm run dev                       # local Worker + local D1 at http://localhost:8787
```

Deploy:

```bash
npx wrangler login
npx wrangler d1 create snip       # paste the database_id it prints into wrangler.jsonc
npm run deploy                    # applies migrations, then deploys
```

## Project layout

```
src/index.ts         Worker: routing, API, redirects
src/validate.ts      URL/alias validation and code generation
migrations/          D1 schema
web/                 static frontend (vanilla JS)
test/                unit tests (node:test)
wrangler.jsonc       Worker, D1, assets and rate-limit configuration
```

## History

Snip was first built on AWS with CDK (CloudFront, S3, API Gateway, Lambda and DynamoDB). That version is in the first commit of this repo. Moving it to Cloudflare cut the app from six services to one Worker and one database.
