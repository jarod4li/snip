# Snip: a serverless URL shortener on AWS

Snip turns long URLs into short links and records every click by day and by country. It is fully serverless: it costs almost nothing when idle and scales automatically with traffic. The whole stack is defined in TypeScript with **AWS CDK**.

**Live demo:** `https://<your-distribution>.cloudfront.net` *(replace after deploy)*

## Architecture

```
                 ┌──────────────── Amazon CloudFront ────────────────┐
                 │  one HTTPS domain · HTTP/3 · security headers      │
   browser ────▶ │                                                    │
                 │  /*      ──▶ S3 (private, Origin Access Control)   │  static site
                 │  /api/*  ──┐                                       │
                 │  /r/*    ──┴▶ API Gateway (HTTP API, throttled)     │
                 └───────────────────────┬────────────────────────────┘
                                         │
                   ┌─────────────────────┼─────────────────────┐
                   ▼                     ▼                     ▼
             λ Shorten              λ Redirect               λ Stats
             PutItem                UpdateItem (atomic)      Query
                   └─────────────────────┼─────────────────────┘
                                         ▼
                              Amazon DynamoDB (on-demand)
```

| Route | Lambda | What it does |
|---|---|---|
| `POST /api/links` | `shorten` | Validates the URL and writes the link with a conditional put, so codes and aliases never collide |
| `GET /r/{code}` | `redirect` | Increments the click counter and reads the URL in **one** atomic `UpdateItem`, then returns a 302 |
| `GET /api/links/{code}/stats` | `stats` | Fetches the link's metadata and all its counters with a **single** `Query` |

### DynamoDB single-table design

| PK | SK | Attributes |
|---|---|---|
| `LINK#abc1234` | `META` | `url`, `createdAt`, `clicks` |
| `LINK#abc1234` | `DAY#2026-11-30` | `count` |
| `LINK#abc1234` | `COUNTRY#US` | `count` |

Each link's data sits in one item collection, so the stats page costs a single read. Counters use `ADD`, so concurrent clicks never conflict. Country data comes from CloudFront's `CloudFront-Viewer-Country` header, so no IP addresses are ever stored.

## Design decisions

- **One domain through CloudFront.** The site and the API share an origin, so there is no CORS, and the S3 bucket stays fully private behind Origin Access Control.
- **Least-privilege IAM.** Each function gets only the one DynamoDB action it uses (`PutItem`, `UpdateItem` or `Query`).
- **Cost controls.** On-demand DynamoDB, arm64 Lambdas, API stage throttling (25 rps, burst of 50), CloudFront PriceClass 100 and 2-week log retention.
- **Safety.** Only `http`/`https` targets are accepted (so `javascript:` and `data:` URLs are rejected), URLs are capped at 2,048 characters, and some aliases are reserved.
- **Analytics never block the redirect.** The day and country counters are written in parallel with `Promise.allSettled`.
- **Clean teardown.** Every resource uses `RemovalPolicy.DESTROY`, so `npm run destroy` removes everything.

## Run it yourself

Requirements: Node 20+ and AWS credentials (`aws configure`).

```bash
npm install
npm test                         # unit tests for validation and code generation
npx cdk bootstrap                # once per account and region
npm run deploy                   # prints SiteUrl when done (~5 min, mostly CloudFront)
npm run destroy                  # tear it all down
```

## Project layout

```
bin/app.ts           CDK entry point
lib/snip-stack.ts    all infrastructure (DynamoDB, Lambda, API Gateway, S3, CloudFront)
lambda/              TypeScript handlers, bundled with esbuild
web/                 static frontend (vanilla JS, no build step)
test/                unit tests (node:test)
```

## Cost

At portfolio-level traffic, this runs within the AWS Free Tier or costs a few cents a month. Every service is billed per request, with no always-on servers.
