import { assistantSource, externalAssistantStatus, externalProviderChoices } from "./status";
import { expect, test } from "bun:test";

const connection = (keyPrefix: string | null, lastSeenAt: string | null) => ({
  keyPrefix,
  keyCreatedAt: keyPrefix && "2026-12-01T10:00:00.000Z",
  lastSeenAt,
  signalUrl: "missing" as const,
});

test.each([
  [true, connection(null, null), "not-connected"],
  [true, connection("abcd1234", null), "waiting"],
  [true, connection("abcd1234", "2026-12-01T10:05:00.000Z"), "connected"],
  [false, connection("abcd1234", "2026-12-01T10:05:00.000Z"), "off"],
  [false, connection(null, null), "off"],
] as const)("an assistant enabled %p with %p is %p", (enabled, link, status) => {
  expect(externalAssistantStatus({ enabled, connection: link })).toBe(status);
});

test("the account label follows the provider only when it is set", () => {
  expect(assistantSource({ provider: "muse", label: "Work account" })).toBe("Muse · Work account");
  expect(assistantSource({ provider: "muse", label: null })).toBe("Muse");
});

test("only providers that join with a key can be added", () => {
  expect(externalProviderChoices.map(({ provider, available }) => [provider, available])).toEqual([
    ["muse", true],
    ["grok_bot", false],
    ["openai_dots", false],
  ]);
});
