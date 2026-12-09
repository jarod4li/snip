import { test } from "node:test";
import assert from "node:assert/strict";
import { ALIAS_PATTERN, CODE_LENGTH, generateCode, validateAlias, validateUrl } from "../lambda/shared";

test("generateCode returns a valid, URL-safe code", () => {
  for (let i = 0; i < 1000; i++) {
    const code = generateCode();
    assert.equal(code.length, CODE_LENGTH);
    assert.match(code, ALIAS_PATTERN);
    assert.doesNotMatch(code, /[0O1lI]/);
  }
});

test("validateUrl accepts http(s) and normalizes", () => {
  assert.deepEqual(validateUrl("  https://Example.com/a?b=1 "), { url: "https://example.com/a?b=1" });
  assert.deepEqual(validateUrl("http://localhost:3000"), { url: "http://localhost:3000/" });
});

test("validateUrl rejects dangerous or malformed input", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "ftp://x.com", "not a url", "", 42, undefined]) {
    assert.ok("error" in validateUrl(bad), `expected rejection for ${String(bad)}`);
  }
  assert.ok("error" in validateUrl("https://x.com/" + "a".repeat(2048)));
});

test("validateAlias", () => {
  assert.deepEqual(validateAlias(undefined), {});
  assert.deepEqual(validateAlias("my-link_1"), { alias: "my-link_1" });
  for (const bad of ["ab", "has space", "a/b", "x".repeat(33), "API", "stats"]) {
    assert.ok("error" in validateAlias(bad), `expected rejection for ${bad}`);
  }
});
