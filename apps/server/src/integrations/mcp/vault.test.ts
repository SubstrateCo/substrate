import { openSecret, sealSecret } from "./vault";
import { afterEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

const current = process.env.MCP_ENCRYPTION_KEY;
const previous = process.env.MCP_PREVIOUS_ENCRYPTION_KEY;

afterEach(() => {
  if (current === undefined) delete process.env.MCP_ENCRYPTION_KEY;
  else process.env.MCP_ENCRYPTION_KEY = current;
  if (previous === undefined) delete process.env.MCP_PREVIOUS_ENCRYPTION_KEY;
  else process.env.MCP_PREVIOUS_ENCRYPTION_KEY = previous;
});

test("a stored credential cannot be moved, repurposed or altered", () => {
  const seal = () => sealSecret("org", "conn", "credential", "key-🔐");
  const record = seal();
  expect(seal()).not.toBe(record);
  expect(openSecret("org", "conn", "credential", record)).toBe("key-🔐");
  expect(() => openSecret("other", "conn", "credential", record)).toThrow();
  expect(() => openSecret("org", "other", "credential", record)).toThrow();
  expect(() => openSecret("org", "conn", "grant", record)).toThrow();
  const altered = record.slice(0, -4) + (record.at(-4) === "a" ? "b" : "a") + record.slice(-3);
  expect(() => openSecret("org", "conn", "credential", altered)).toThrow();
});

test("rotation reads old grants only while the prior key is configured and encrypts new grants with the active key", () => {
  const old = sealSecret("org", "conn", "grant", "old");
  process.env.MCP_PREVIOUS_ENCRYPTION_KEY = process.env.MCP_ENCRYPTION_KEY;
  process.env.MCP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  expect(openSecret("org", "conn", "grant", old)).toBe("old");
  const fresh = sealSecret("org", "conn", "grant", "new");
  delete process.env.MCP_PREVIOUS_ENCRYPTION_KEY;
  expect(() => openSecret("org", "conn", "grant", old)).toThrow();
  expect(openSecret("org", "conn", "grant", fresh)).toBe("new");
});

test("a missing or malformed encryption key never permits plaintext storage", () => {
  delete process.env.MCP_ENCRYPTION_KEY;
  expect(() => sealSecret("org", "conn", "credential", "secret")).toThrow();
  process.env.MCP_ENCRYPTION_KEY = "short";
  expect(() => sealSecret("org", "conn", "credential", "secret")).toThrow();
});
