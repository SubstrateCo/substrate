import { secretCipher } from "./cipher.ts";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

test("authenticated encryption round-trips, randomizes nonces and rejects tampering or another key", () => {
  const cipher = secretCipher(randomBytes(32));
  const value = cipher.encrypt("private-token-π");
  expect(cipher.decrypt(value)).toBe("private-token-π");
  expect(cipher.encrypt("private-token-π")).not.toBe(value);
  const modified = Buffer.from(value, "base64url");
  modified[modified.length - 1]! ^= 1;
  expect(() => cipher.decrypt(modified.toString("base64url"))).toThrow();
  expect(() => secretCipher(randomBytes(32)).decrypt(value)).toThrow();
});
