import { assistantSource, externalAssistantStatus, externalProviderChoices } from "./status";
import { expect, test } from "bun:test";

const connection = (keyPrefix: string | null, lastSeenAt: string | null) => ({
  kind: "key" as const,
  connectedAt: null,
  keyPrefix,
  keyCreatedAt: keyPrefix && "2026-12-01T10:00:00.000Z",
  lastSeenAt,
  signalUrl: "missing" as const,
  webhook: null,
  eventSubscriptions: { active: 0, refreshBefore: null },
});

const signIn = (connectedAt: string | null) => ({
  kind: "oauth" as const,
  connectedAt,
  keyPrefix: null,
  keyCreatedAt: null,
  lastSeenAt: null,
  signalUrl: "missing" as const,
  webhook: null,
  eventSubscriptions: { active: 0, refreshBefore: null },
});

test.each([
  [true, connection(null, null), "not-connected"],
  [true, connection("abcd1234", null), "waiting"],
  // Connected, but its setup checklist is open: no signal URL and no reply yet.
  [true, connection("abcd1234", "2026-12-01T10:05:00.000Z"), "setup-incomplete"],
  [false, connection("abcd1234", "2026-12-01T10:05:00.000Z"), "off"],
  [false, connection(null, null), "off"],
] as const)("a key assistant enabled %p with %p is %p", (enabled, link, status) => {
  expect(
    externalAssistantStatus({ provider: "muse", verifiedAt: null, enabled, connection: link }),
  ).toBe(status);
});

test.each([
  [true, signIn(null), "not-connected"],
  [true, signIn("2026-12-01T10:05:00.000Z"), "setup-incomplete"],
  [false, signIn("2026-12-01T10:05:00.000Z"), "off"],
] as const)("a sign-in assistant enabled %p with %p is %p", (enabled, link, status) => {
  expect(
    externalAssistantStatus({
      provider: "openai_dots",
      verifiedAt: null,
      enabled,
      connection: link,
    }),
  ).toBe(status);
});

test("the account label follows the provider only when it is set", () => {
  expect(assistantSource({ provider: "muse", label: "Work account" })).toBe("Muse · Work account");
  expect(assistantSource({ provider: "muse", label: null })).toBe("Muse");
});

test("every provider can be added, each described by how it connects", () => {
  expect(
    externalProviderChoices.map(({ provider, available, description }) => [
      provider,
      available,
      description,
    ]),
  ).toEqual([
    ["muse", true, "Connect it with a key."],
    ["grok_bot", true, "Connect it with a key."],
    ["openai_dots", true, "Connect it by signing in."],
  ]);
});
