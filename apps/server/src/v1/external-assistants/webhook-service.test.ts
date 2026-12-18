import { wakeChannelRepositories } from "@substrate/database/external-assistants";

import { assistantSettings } from "../../../../../packages/database/src/features/external-assistants/identity/test-support";
import { externalAssistant } from "../../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { grokAssistant } from "../../../../../packages/database/src/features/external-assistants/wake/test-support";
import { externalWakeChannels } from "../../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { serverSecretBox } from "../../shared/secret-box";
import type { WakeRequest } from "./wake/request";
import { createExternalWebhookService } from "./webhook-service";
import { expect, test } from "bun:test";

const f = setupDatabase();
const box = serverSecretBox("test-secret-with-at-least-32-characters");
const url = "https://hooks.example.com/routine/abc";
const key = "grok-sender-key-1234";

function service(answer: number | "down" = 202) {
  const sent: WakeRequest[] = [];
  const webhooks = createExternalWebhookService({
    publish: async (committed) => committed.result,
    channels: wakeChannelRepositories(f.db),
    box,
    async send(request) {
      sent.push(request);
      if (answer === "down") throw new Error("unreachable");
      return answer;
    },
    // The real check resolves DNS; here every https URL is public.
    unusableUrl: async (value) => (value.startsWith("https://") ? null : "Use https."),
    apiURL: "https://api.example.test",
  });
  return { webhooks, sent };
}

const scope = () => ({ userId: "alice", organizationId: f.orgA });
const listed = async (id: string) =>
  (await assistantSettings(f.db, "alice", f.orgA).list()).find((row) => row.id === id)!;

test("the key is stored sealed, never returned, and sent only to the webhook as a bearer token", async () => {
  const grok = await grokAssistant(f);
  const { webhooks, sent } = service(202);
  const owner = scope();
  expect(await webhooks.set(owner, { id: grok.id, url, key: ` ${key} ` })).toEqual({
    success: true,
    data: null,
  });
  const [row] = await f.db.select().from(externalWakeChannels);
  expect(row!.secretCiphertext).not.toContain(key);
  expect(await box.open(row!.secretCiphertext)).toBe(key);
  const tested = await webhooks.test(owner, grok.id);
  expect(tested).toEqual({ success: true, data: { outcome: "sent", httpStatus: 202 } });
  expect(sent[0]!.headers.authorization).toBe(`Bearer ${key}`);
  const assistant = await listed(grok.id);
  expect(assistant.connection.webhook).toMatchObject({ status: "active", lastStatus: "sent" });
  expect(assistant.connection.webhook?.verifiedAt).not.toBeNull();
  expect(JSON.stringify([tested, assistant])).not.toContain(key);
  expect(JSON.stringify(assistant)).not.toContain(url);
});

test("a refused or unreachable test shows its outcome, and the third refusal ends the webhook", async () => {
  const grok = await grokAssistant(f);
  const owner = scope();
  await service().webhooks.set(owner, { id: grok.id, url, key });
  expect(await service("down").webhooks.test(owner, grok.id)).toEqual({
    success: true,
    data: { outcome: "failed", httpStatus: null },
  });
  const refused = service(401).webhooks;
  for (let attempt = 0; attempt < 3; attempt++) await refused.test(owner, grok.id);
  expect((await listed(grok.id)).connection.webhook).toMatchObject({
    status: "ended",
    endedReason: "refused",
  });
});

test("a URL that is not public HTTPS, a provider without webhooks and a missing webhook are refused with a fix", async () => {
  const grok = await grokAssistant(f);
  const muse = await externalAssistant(f);
  const { webhooks } = service();
  const owner = scope();
  expect(
    await webhooks.set(owner, { id: grok.id, url: "http://hooks.example.com", key }),
  ).toMatchObject({
    success: false,
    error: { code: "INVALID_INPUT", message: "Use https." },
  });
  expect(await webhooks.set(owner, { id: muse.id, url, key })).toMatchObject({
    success: false,
    error: { message: "Muse cannot receive webhooks." },
  });
  expect(await webhooks.test(owner, grok.id)).toMatchObject({
    success: false,
    error: { message: "Add the webhook first, then test it." },
  });
  expect(await f.db.select().from(externalWakeChannels)).toEqual([]);
});
