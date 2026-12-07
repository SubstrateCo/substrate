import { externalKeyPrefix, isExternalKey } from "./providers.ts";
import { expect, test } from "bun:test";

const secret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

test("a key is the prefix and 32 random bytes in base64url", () => {
  for (let i = 0; i < 20; i++) expect(isExternalKey(`${externalKeyPrefix}${secret()}`)).toBe(true);
});

test("a key with another prefix, length or alphabet is refused", () => {
  const body = secret();
  for (const key of [
    `sk_${body}`,
    body,
    `${externalKeyPrefix}${body.slice(1)}`,
    `${externalKeyPrefix}${body}A`,
    `${externalKeyPrefix}${body.slice(1)}+`,
    ` ${externalKeyPrefix}${body}`,
  ])
    expect(isExternalKey(key)).toBe(false);
});
