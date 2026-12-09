const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/l/I
export const CODE_LENGTH = 7;
export const ALIAS_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
export const RESERVED = new Set(["api", "r", "s", "stats", "admin", "index", "assets"]);
export const MAX_URL_LENGTH = 2048;

export function generateCode(length = CODE_LENGTH): string {
  // Web Crypto works in both Workers and Node. With 32-bit values the modulo bias
  // over a 57-character alphabet is around 1 in 75 million, which is negligible.
  const values = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(values, (v) => ALPHABET[v % ALPHABET.length]).join("");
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
