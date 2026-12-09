-- Links and their running click total
CREATE TABLE links (
  code       TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  created_at TEXT NOT NULL,
  clicks     INTEGER NOT NULL DEFAULT 0
);

-- Clicks per link per UTC day
CREATE TABLE daily_clicks (
  code  TEXT NOT NULL REFERENCES links(code) ON DELETE CASCADE,
  day   TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, day)
);

-- Clicks per link per country (ISO 3166 code from Cloudflare, "XX" if unknown)
CREATE TABLE country_clicks (
  code    TEXT NOT NULL REFERENCES links(code) ON DELETE CASCADE,
  country TEXT NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, country)
);
