import { interactionWrite } from "./interactions.ts";
import { expect, test } from "bun:test";

test("publishing a message requires explicit audience consent", () => {
  const input = {
    organizationId: "org",
    action: "publishInteraction",
    participants: [crypto.randomUUID()],
    kind: "message",
    summary: "Approved",
    occurredAt: "2026-11-12T12:00:00.000Z",
    messageId: crypto.randomUUID(),
  };
  expect(interactionWrite.safeParse({ ...input, consentToContactAudience: true }).success).toBe(
    true,
  );
  expect(interactionWrite.safeParse(input).success).toBe(false);
  for (const consentToContactAudience of [false, null, "true"]) {
    expect(interactionWrite.safeParse({ ...input, consentToContactAudience }).success).toBe(false);
  }
});
