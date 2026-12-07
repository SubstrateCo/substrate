import type { ExternalWebhookStatus } from "@substrate/contracts/external-assistants";

import { takesWebhook, webhookSummary, webhookTestMessage } from "./webhook";
import { expect, test } from "bun:test";

const at = "2026-12-07T10:00:00.000Z";
const active: ExternalWebhookStatus = {
  status: "active",
  endedReason: null,
  verifiedAt: null,
  lastDeliveryAt: null,
  lastStatus: null,
};

test("only providers whose wake channels include a webhook take one", () => {
  expect(takesWebhook("grok_bot")).toBe(true);
  expect(takesWebhook("muse")).toBe(false);
  expect(takesWebhook("openai_dots")).toBe(false);
});

test("the row says what the webhook does now, and names the provider's app", () => {
  expect(webhookSummary(null, "grok_bot")).toEqual({
    state: "missing",
    text: "Not set up — the assistant checks every few minutes.",
    since: null,
  });
  expect(webhookSummary(active, "grok_bot")).toMatchObject({
    state: "active",
    text: "Active · no wake sent yet.",
  });
  expect(
    webhookSummary(
      { ...active, verifiedAt: at, lastDeliveryAt: at, lastStatus: "sent" },
      "grok_bot",
    ),
  ).toEqual({ state: "active", text: "Active · last wake", since: at });
  expect(
    webhookSummary({ ...active, lastDeliveryAt: at, lastStatus: "refused" }, "grok_bot"),
  ).toEqual({
    state: "failing",
    text: "Active · Grok refused the key on the last wake.",
    since: null,
  });
  expect(webhookSummary({ ...active, lastStatus: "failed" }, "grok_bot").state).toBe("failing");
});

test("an ended webhook says why and asks for a replacement", () => {
  const ended = { ...active, status: "ended" as const, lastStatus: "refused" as const };
  expect(webhookSummary({ ...ended, endedReason: "refused" }, "grok_bot")).toEqual({
    state: "ended",
    text: "Stopped: Grok refused the key. Replace it with the routine's current URL and key.",
    since: null,
  });
  expect(webhookSummary({ ...ended, endedReason: "gone" }, "grok_bot").text).toContain(
    "no longer exists in Grok",
  );
});

test("a test wake's result reads as success only when the provider accepted it", () => {
  expect(webhookTestMessage({ outcome: "sent", httpStatus: 202 }, "grok_bot")).toEqual({
    ok: true,
    message: "Grok accepted the test wake.",
  });
  expect(webhookTestMessage({ outcome: "refused", httpStatus: 401 }, "grok_bot").ok).toBe(false);
  expect(webhookTestMessage({ outcome: "rejected", httpStatus: 400 }, "grok_bot").message).toBe(
    "Grok did not accept the test wake (HTTP 400).",
  );
  expect(webhookTestMessage({ outcome: "failed", httpStatus: null }, "grok_bot").message).toBe(
    "Grok did not answer the test wake. Try again later.",
  );
});
