import type { ExternalWebhookStatus } from "@substrate/contracts/external-assistants";

import { connectionSteps, setupComplete } from "./connection-steps";
import { expect, test } from "bun:test";

const created = "2026-12-01T10:00:00.000Z";
const seen = "2026-12-01T10:05:00.000Z";
const replied = "2026-12-01T10:09:00.000Z";
const replaced = "2026-12-03T08:00:00.000Z";

type KeyConnection = Partial<{
  keyPrefix: string | null;
  keyCreatedAt: string | null;
  lastSeenAt: string | null;
  signalUrl: "active" | "missing" | "ended";
  webhook: ExternalWebhookStatus | null;
}>;

const muse = (connection: KeyConnection, verifiedAt: string | null = null) => ({
  provider: "muse" as const,
  verifiedAt,
  connection: {
    kind: "key" as const,
    connectedAt: null,
    keyPrefix: null,
    keyCreatedAt: null,
    lastSeenAt: null,
    signalUrl: "missing" as const,
    webhook: null,
    eventSubscriptions: none,
    ...connection,
  },
});

const none = { active: 0, refreshBefore: null };
const renewsBefore = "2026-12-02T10:00:00.000Z";
const subscribed = { active: 1, refreshBefore: renewsBefore };

const dots = (
  connectedAt: string | null,
  verifiedAt: string | null = null,
  eventSubscriptions: { active: number; refreshBefore: string | null } = subscribed,
) => ({
  provider: "openai_dots" as const,
  verifiedAt,
  connection: {
    kind: "oauth" as const,
    connectedAt,
    keyPrefix: null,
    keyCreatedAt: null,
    lastSeenAt: null,
    signalUrl: "missing" as const,
    webhook: null,
    eventSubscriptions,
  },
});

const states = (steps: ReturnType<typeof connectionSteps>) =>
  steps.map((step) => [step.key, step.state]);

test("a new assistant has every step left to do", () => {
  expect(states(connectionSteps(muse({})))).toEqual([
    ["key", "pending"],
    ["contact", "pending"],
    ["receiving", "pending"],
    ["reply", "pending"],
  ]);
});

test("a fully connected assistant has every step done, each at its own time", () => {
  const steps = connectionSteps(
    muse(
      { keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen, signalUrl: "active" },
      replied,
    ),
  );
  expect(steps.map((step) => [step.key, step.state, step.at])).toEqual([
    ["key", "done", created],
    ["contact", "done", seen],
    ["receiving", "done", null],
    ["reply", "done", replied],
  ]);
  expect(setupComplete(steps)).toBe(true);
});

test("after a key replace, steps that happened below a pending one read as done before", () => {
  // The new key has no call yet, and the old key's signal URL ended with it.
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_efgh", keyCreatedAt: replaced, signalUrl: "ended" }, replied),
  );
  expect(steps.map((step) => [step.key, step.state, step.at])).toEqual([
    ["key", "done", replaced],
    ["contact", "pending", null],
    ["receiving", "pending", null],
    ["reply", "before", replied],
  ]);
  expect(steps[3]?.detail).toBe("It replied here before.");
  expect(setupComplete(steps)).toBe(false);
});

test("a reply without a signal URL waits for receiving before it counts", () => {
  const steps = connectionSteps(
    muse({ keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen }, replied),
  );
  expect(states(steps)).toEqual([
    ["key", "done"],
    ["contact", "done"],
    ["receiving", "pending"],
    ["reply", "before"],
  ]);
  expect(steps[2]?.detail).toBe(
    "The assistant checks for work on its own schedule until this is set up.",
  );
});

test("a webhook provider's receiving step counts only once its webhook accepted a wake", () => {
  const grok = (webhook: ExternalWebhookStatus | null) =>
    connectionSteps({
      ...muse({ keyPrefix: "sbx_abcd", keyCreatedAt: created, lastSeenAt: seen, webhook }, replied),
      provider: "grok_bot",
    });
  const webhook: ExternalWebhookStatus = {
    status: "active",
    endedReason: null,
    verifiedAt: null,
    lastDeliveryAt: null,
    lastStatus: null,
  };
  const receiving = (steps: ReturnType<typeof connectionSteps>) =>
    steps.find((step) => step.key === "receiving");
  expect(receiving(grok(null))).toMatchObject({
    state: "pending",
    detail:
      "Add the webhook under Instant replies so the assistant answers at once. Until then it checks every few minutes.",
  });
  // Saved, but no wake accepted yet.
  expect(receiving(grok(webhook))?.state).toBe("pending");
  const verified = grok({ ...webhook, verifiedAt: seen, lastDeliveryAt: seen, lastStatus: "sent" });
  expect(receiving(verified)).toMatchObject({ state: "done", at: seen });
  expect(setupComplete(verified)).toBe(true);
  // A webhook the server stopped no longer counts, though it accepted wakes before.
  expect(
    receiving(grok({ ...webhook, status: "ended", endedReason: "refused", verifiedAt: seen }))
      ?.state,
  ).toBe("pending");
});

test("an assistant that subscribes to events has receiving done while a subscription is live", () => {
  const live = connectionSteps(dots(seen, replied));
  expect(live.find((step) => step.key === "receiving")).toMatchObject({
    state: "done",
    detail: "The assistant subscribed to new work and hears about it as soon as it arrives.",
  });
  const lapsed = connectionSteps(dots(seen, replied, none));
  expect(states(lapsed)).toEqual([
    ["allowed", "done"],
    ["receiving", "pending"],
    ["reply", "before"],
  ]);
  expect(lapsed[1]!.detail).toBe(
    "The assistant subscribes to new work by itself. Until it does, it checks on its own schedule.",
  );
});

test("a sign-in assistant starts with the allowed connection and names its app's next step", () => {
  const steps = connectionSteps(dots(null, null, none));
  expect(states(steps)).toEqual([
    ["allowed", "pending"],
    ["receiving", "pending"],
    ["reply", "pending"],
  ]);
  expect(steps[0]).toMatchObject({
    title: "Connection allowed",
    detail: "In ChatGPT, add a connector with this URL, then sign in and allow the connection.",
  });
});

test("a sign-in assistant that was disconnected keeps its earlier reply as done before", () => {
  expect(states(connectionSteps(dots(null, replied)))).toEqual([
    ["allowed", "pending"],
    ["receiving", "before"],
    ["reply", "before"],
  ]);
  const connected = connectionSteps(dots(seen, replied));
  expect(connected.map((step) => [step.key, step.state, step.at])).toEqual([
    ["allowed", "done", seen],
    ["receiving", "done", null],
    ["reply", "done", replied],
  ]);
  expect(setupComplete(connected)).toBe(true);
});
