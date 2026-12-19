import { externalKeyPrefix, isExternalKey } from "./providers.ts";
import { expect, test } from "bun:test";

const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const secret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(64)), (byte) => letters[byte % 52]).join("");

test("a key is the prefix and 64 letters", () => {
  for (let i = 0; i < 20; i++) expect(isExternalKey(`${externalKeyPrefix}${secret()}`)).toBe(true);
});

test("a key with another prefix, length or alphabet is refused", () => {
  const body = secret();
  for (const key of [
    `sk_${body}`,
    body,
    `${externalKeyPrefix}${body.slice(1)}`,
    `${externalKeyPrefix}${body}A`,
    `${externalKeyPrefix}${body.slice(1)}1`,
    `${externalKeyPrefix}${body.slice(1)}-`,
    ` ${externalKeyPrefix}${body}`,
  ])
    expect(isExternalKey(key)).toBe(false);
});
