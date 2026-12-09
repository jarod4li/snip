import { ALIAS_PATTERN, generateCode, validateAlias, validateUrl } from "./validate";

/**
 * One Worker serves the whole app. Static files in web/ are answered by Cloudflare's
 * asset layer before this code runs; everything else lands here:
 *
 *   POST /api/links               create a short link
 *   GET  /api/links/:code/stats   click analytics for a link
 *   GET  /r/:code                 302 to the target URL and record the click
 */
export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    try {
      if (request.method === "POST" && url.pathname === "/api/links") {
        return await createLink(request, env);
      }
      if (request.method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "links" && parts[3] === "stats") {
        return await getStats(parts[2], env);
      }
      if (request.method === "GET" && parts.length === 2 && parts[0] === "r") {
        return await redirect(parts[1], request, env, ctx);
      }
      return json(404, { error: "not found" });
    } catch (err) {
      console.error(err);
      return json(500, { error: "internal error" });
    }
  },
} satisfies ExportedHandler<Env>;

async function createLink(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await env.CREATE_LIMITER.limit({ key: ip });
  if (!success) return json(429, { error: "too many links created, try again in a minute" });

  let body: { url?: unknown; alias?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "request body must be JSON" });
  }
  const target = validateUrl(body.url);
  if ("error" in target) return json(400, target);
  const alias = validateAlias(body.alias);
  if ("error" in alias) return json(400, alias);

  const createdAt = new Date().toISOString();
  // A custom alias gets one attempt; a random code retries on the (very unlikely) collision.
  const attempts = alias.alias ? 1 : 3;
  for (let i = 0; i < attempts; i++) {
    const code = alias.alias ?? generateCode();
    const { meta } = await env.DB.prepare(
      "INSERT INTO links (code, url, created_at) VALUES (?, ?, ?) ON CONFLICT(code) DO NOTHING",
    )
      .bind(code, target.url, createdAt)
      .run();
    if (meta.changes === 1) return json(201, { code, url: target.url, createdAt });
    if (alias.alias) return json(409, { error: "that alias is already taken" });
  }
  return json(503, { error: "could not allocate a short code, please retry" });
}

async function redirect(code: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const missing = Response.redirect(new URL(`/?missing=${encodeURIComponent(code)}`, request.url).toString(), 302);
  if (!ALIAS_PATTERN.test(code)) return missing;

  // Bump the total and read the URL in one atomic statement.
  const row = await env.DB.prepare("UPDATE links SET clicks = clicks + 1 WHERE code = ? RETURNING url")
    .bind(code)
    .first<{ url: string }>();
  if (!row) return missing;

  // Daily and country counters are written after the response is sent,
  // so analytics never slow the redirect down.
  const day = new Date().toISOString().slice(0, 10);
  const country = (typeof request.cf?.country === "string" ? request.cf.country : "XX").slice(0, 2);
  ctx.waitUntil(
    env.DB.batch([
      env.DB.prepare(
        "INSERT INTO daily_clicks (code, day, count) VALUES (?, ?, 1) ON CONFLICT(code, day) DO UPDATE SET count = count + 1",
      ).bind(code, day),
      env.DB.prepare(
        "INSERT INTO country_clicks (code, country, count) VALUES (?, ?, 1) ON CONFLICT(code, country) DO UPDATE SET count = count + 1",
      ).bind(code, country),
    ]),
  );

  return new Response(null, { status: 302, headers: { location: row.url, "cache-control": "no-store" } });
}

const DAYS = 30;

async function getStats(code: string, env: Env): Promise<Response> {
  if (!ALIAS_PATTERN.test(code)) return json(404, { error: "link not found" });

  const since = utcDay(-(DAYS - 1));
  const [link, days, countries] = await env.DB.batch([
    env.DB.prepare("SELECT url, created_at AS createdAt, clicks FROM links WHERE code = ?").bind(code),
    env.DB.prepare("SELECT day, count FROM daily_clicks WHERE code = ? AND day >= ?").bind(code, since),
    env.DB.prepare(
      "SELECT country, count AS clicks FROM country_clicks WHERE code = ? ORDER BY count DESC LIMIT 10",
    ).bind(code),
  ]);

  const meta = link.results[0] as { url: string; createdAt: string; clicks: number } | undefined;
  if (!meta) return json(404, { error: "link not found" });

  // Dense series so the chart has a bar (possibly zero) for every day.
  const byDay = new Map((days.results as { day: string; count: number }[]).map((d) => [d.day, d.count]));
  const daily = Array.from({ length: DAYS }, (_, i) => {
    const date = utcDay(i - (DAYS - 1));
    return { date, clicks: byDay.get(date) ?? 0 };
  });

  return json(200, { code, ...meta, daily, countries: countries.results });
}

function utcDay(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
