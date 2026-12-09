import { randomInt } from "node:crypto";
import type { APIGatewayProxyResultV2 } from "aws-lambda";

/**
 * Single-table design (table name comes from the TABLE_NAME env var):
 *
 *   PK            SK                 attributes
 *   LINK#<code>   META               url, createdAt, clicks
 *   LINK#<code>   DAY#2026-11-30     count
 *   LINK#<code>   COUNTRY#US         count
 *
 * One Query on PK returns everything the stats page needs.
 */
export const TABLE_NAME = process.env.TABLE_NAME ?? "";
export const linkKey = (code: string) => `LINK#${code}`;

const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/l/I
export const CODE_LENGTH = 7;
export const ALIAS_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
export const RESERVED = new Set(["api", "r", "s", "stats", "admin", "index", "assets"]);
export const MAX_URL_LENGTH = 2048;

export function generateCode(length = CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Returns a normalized http(s) URL, or an error message. */
export function validateUrl(input: unknown): { url: string } | { error: string } {
  if (typeof input !== "string" || input.trim() === "") return { error: "url is required" };
  const raw = input.trim();
  if (raw.length > MAX_URL_LENGTH) return { error: `url must be at most ${MAX_URL_LENGTH} characters` };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "url is not a valid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "only http and https URLs are allowed" };
  }
  return { url: parsed.toString() };
}

export function validateAlias(input: unknown): { alias?: string } | { error: string } {
  if (input === undefined || input === null || input === "") return {};
  if (typeof input !== "string" || !ALIAS_PATTERN.test(input)) {
    return { error: "alias must be 3-32 characters: letters, digits, _ or -" };
  }
  if (RESERVED.has(input.toLowerCase())) return { error: "that alias is reserved" };
  return { alias: input };
}

export function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}
