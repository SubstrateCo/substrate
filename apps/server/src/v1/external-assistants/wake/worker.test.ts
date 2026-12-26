import { wakeEvent } from "@substrate/contracts/external-assistants";
import {
  claimWakes,
  finishWake,
  loadWake,
  wakeRetryDelayMs,
} from "@substrate/database/external-assistants";

import { assistantDm } from "../../../../../../packages/database/src/features/external-assistants/inbox/test-support";
import {
  channelOf,
  grokAssistant,
  wakesOf,
  webhookChannel,
} from "../../../../../../packages/database/src/features/external-assistants/wake/test-support";
import { setupDatabase } from "../../../../../../packages/database/src/testing/database/database";
import { serverSecretBox } from "../../../shared/secret-box";
import { wakeRequest, type WakeRequest } from "./request";
import { createWakeWorker } from "./worker";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

const f = setupDatabase();
const box = serverSecretBox("test-secret-with-at-least-32-characters");
const apiURL = "https://api.example.test";

/** A Grok assistant whose webhook answers `statuses` in turn (a thrown sender for "down"). */
async function hooked(statuses: (number | "down")[], secretCiphertext?: string) {
  const assistant = await grokAssistant(f);
  const channel = await webhookChannel(f, assistant.id, {
    secretCiphertext: secretCiphertext ?? (await box.seal("grok-sender-key")),
  });
  const dm = await assistantDm(f, assistant);
  const sent: WakeRequest[] = [];
  const failures: string[] = [];
  const outcomes: string[] = [];
  const worker = createWakeWorker({
    claim: () => claimWakes(f.db),
    retryDelayMs: wakeRetryDelayMs,
    load: (claimed) => loadWake(f.db, claimed),
    build: async (claimed, wake) =>
      wakeRequest(wake, await box.open(wake.secretCiphertext), apiURL, claimed),
    async send(request) {
      sent.push(request);
      const status = statuses.shift() ?? 200;
      if (status === "down") throw new Error("unreachable");
      return status;
    },
    async finish(claimed, outcome) {
      outcomes.push(outcome);
      await finishWake(f.db, claimed, outcome);
    },
    reportFailure: (message) => failures.push(message),
  });
  const run = () =>
    Effect.runPromise(
      worker.pipe(
        Effect.flatMap((loop) => loop.idle),
        Effect.scoped,
      ),
    );
  const message = (body: string) => f.messaging("alice").sendMessage(dm.id, body);
  return { assistant, channel, sent, failures, outcomes, run, message };
}

test("a new item wakes the webhook with the opened key, and the channel is verified", async () => {
  const x = await hooked([202]);
  await x.message("Draft the notes");
  await x.run();
  expect(x.sent).toHaveLength(1);
  expect(x.sent[0]!.headers.authorization).toBe("Bearer grok-sender-key");
  expect(wakeEvent.parse(JSON.parse(x.sent[0]!.body))).toMatchObject({
    assistantId: x.assistant.id,
    reason: "direct_message",
  });
  expect(await wakesOf(f)).toEqual([]);
  expect((await channelOf(f, x.channel.id)).verifiedAt).toBeInstanceOf(Date);
});

test("429, 5xx and an unreachable receiver are retried later; nothing is logged but a fixed line", async () => {
  const x = await hooked([503, "down", 429]);
  await x.message("One");
  await x.message("Two");
  await x.message("Three");
  await x.run();
  expect(x.outcomes).toEqual(["retry", "retry", "retry"]);
  const waiting = await wakesOf(f);
  expect(waiting.map((wake) => wake.attempts)).toEqual([1, 1, 1]);
  // Each waits its backoff: nothing is due again yet.
  for (const wake of waiting) expect(wake.dueAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
  expect(new Set(x.failures)).toEqual(new Set(["An assistant wake failed; it will be retried."]));
  expect(x.failures.join(" ")).not.toContain("hooks.example.com");
});

test("a wake that cannot open its sending key stays queued for retry", async () => {
  const x = await hooked([], "invalid-ciphertext");
  await x.message("One");
  await x.run();
  expect(x.sent).toEqual([]);
  expect(x.outcomes).toEqual(["retry"]);
  expect((await wakesOf(f)).map((wake) => wake.attempts)).toEqual([1]);
});

test("410 ends the channel; its other waiting wakes are skipped without a request", async () => {
  const x = await hooked([410]);
  await x.message("One");
  await x.message("Two");
  await x.run();
  expect(x.sent).toHaveLength(1);
  expect(x.outcomes).toEqual(["gone", "skipped"]);
  expect(await channelOf(f, x.channel.id)).toMatchObject({ endedReason: "gone" });
  expect(await wakesOf(f)).toEqual([]);
});

test("the third refused key in a row ends the channel", async () => {
  const x = await hooked([401, 403, 401]);
  for (const body of ["One", "Two", "Three", "Four"]) await x.message(body);
  await x.run();
  expect(x.outcomes).toEqual(["refused", "refused", "refused", "skipped"]);
  expect(await channelOf(f, x.channel.id)).toMatchObject({
    endedReason: "refused",
    lastStatus: "refused",
  });
});

test("a wake for an item handled before its send is skipped", async () => {
  const x = await hooked([]);
  await x.message("One");
  await f.db.execute(
    sql`UPDATE external_inbox_items SET state = 'handled' WHERE assistant_id = ${x.assistant.id}`,
  );
  await x.run();
  expect(x.sent).toEqual([]);
  expect(x.outcomes).toEqual(["skipped"]);
});
