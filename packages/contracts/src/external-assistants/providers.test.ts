import { externalKeyPrefix, isExternalKey } from "./providers.ts";
import { expect, test } from "bun:test";

const body = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkl";

test("a key is the prefix and 64 letters", () => {
  expect(isExternalKey(`${externalKeyPrefix}${body}`)).toBe(true);
});

test("a key with another prefix, length or alphabet is refused", () => {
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
