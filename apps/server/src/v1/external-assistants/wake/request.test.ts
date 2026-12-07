import { externalMcpUrl, wakeEvent } from "@substrate/contracts/external-assistants";
import type { WakeToSend } from "@substrate/database/external-assistants";

import { wakeBodyLimit, wakeOutcomeOf, wakeRequest, wakeTestRequest } from "./request";
import { expect, test } from "bun:test";

const apiURL = "https://api.example.com";
const assistantId = "0195f0a4-6b8e-7c3d-9a1b-2c3d4e5f6a7b";
const id = () => crypto.randomUUID();
const wake = (): WakeToSend => ({
  kind: "webhook",
  url: "https://hooks.example.com/routine",
  secretCiphertext: "$ba$1$sealed",
  assistantId,
  item: {
    id: id(),
    reason: "subscription",
    sourceRef: {
      subscriptionId: id(),
      conversationId: id(),
      messageIds: Array.from({ length: 50 }, id),
      activityIds: Array.from({ length: 50 }, id),
    },
  },
});

test("a webhook wake carries the key as a bearer token and only IDs in a small body", () => {
  const delivery = { id: id(), attempt: 2 };
  const source = wake();
  const request = wakeRequest(source, "grok-key", apiURL, delivery)!;
  expect(request.url).toBe("https://hooks.example.com/routine");
  expect(request.headers).toEqual({
    authorization: "Bearer grok-key",
    "content-type": "application/json",
    "substrate-event": "assistant.wake",
    "substrate-delivery": delivery.id,
    "substrate-attempt": "2",
  });
  // A full subscription item's ID lists stay out: the assistant reads them with its tools.
  expect(wakeEvent.parse(JSON.parse(request.body))).toEqual({
    assistantId,
    mcpUrl: externalMcpUrl(apiURL, assistantId),
    itemId: source.item.id,
    reason: "subscription",
    conversationId: source.item.sourceRef.conversationId,
  });
  expect(Buffer.byteLength(request.body)).toBeLessThan(wakeBodyLimit);
  expect(request.body).not.toContain("grok-key");
});

test("a kind the server cannot send yet builds no request", () => {
  expect(
    wakeRequest({ ...wake(), kind: "mcp_event" }, "secret", apiURL, { id: id(), attempt: 1 }),
  ).toBeNull();
});

test("a test wake names no item", () => {
  const request = wakeTestRequest(
    { id: id(), url: "https://hooks.example.com/routine", assistantId },
    "grok-key",
    apiURL,
  );
  expect(request.headers["substrate-event"]).toBe("assistant.wake.test");
  expect(JSON.parse(request.body)).toEqual({
    assistantId,
    mcpUrl: externalMcpUrl(apiURL, assistantId),
    test: true,
  });
});

test.each([
  [200, "sent"],
  [204, "sent"],
  [410, "gone"],
  [401, "refused"],
  [403, "refused"],
  [404, "refused"],
  [429, "retry"],
  [500, "retry"],
  [503, "retry"],
  [301, "rejected"],
  [400, "rejected"],
  [422, "rejected"],
] as const)("HTTP %i is %s", (status, outcome) => {
  expect(wakeOutcomeOf(status)).toBe(outcome);
});
