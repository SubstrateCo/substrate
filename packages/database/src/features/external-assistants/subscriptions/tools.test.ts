import { eventGroups } from "@substrate/contracts/activity";
import { coreAppIds } from "@substrate/contracts/apps";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import { ValidationError } from "../../../errors";
import { agentSubscriptions, externalSubscriptions, idempotentRequests } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { externalToolCatalog } from "../execution/catalog";
import { callAs, subscribedAssistant } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

const subscriptionTools = ["subscribe", "update_subscription", "unsubscribe", "list_subscriptions"];

test("subscribe, list, update and unsubscribe round trip; a replay returns the first result", async () => {
  const x = await subscribedAssistant(f);
  const call = <T>(name: string, input: Record<string, string | boolean | string[]>) =>
    callAs<T>(f, x.assistant, name, input);
  const input = {
    requestId: crypto.randomUUID(),
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Tell me when the launch task moves.",
  };
  const created = await call<ExternalToolOutput<"subscribe">>("subscribe", input);
  expect(created).toMatchObject({
    scope: "record",
    record: { recordId: x.task.entityId, type: "task", title: "Ship" },
    conversation: null,
    events: [...eventGroups],
    notDelivered: [],
    includeAgents: false,
    paused: false,
    instructions: input.instructions,
    eventsMatched: 0,
    created: true,
  });
  expect(await call("subscribe", input)).toEqual(created);
  // A new request for the same target returns the subscription unchanged.
  expect(
    await call<ExternalToolOutput<"subscribe">>("subscribe", {
      ...input,
      requestId: crypto.randomUUID(),
    }),
  ).toMatchObject({ subscriptionId: created.subscriptionId, created: false });
  // The direct tool ran: an assistant subscription, never an agent's.
  expect(await f.db.select().from(externalSubscriptions)).toHaveLength(1);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);

  const { created: _, ...view } = created;
  expect(await call("list_subscriptions", {})).toEqual({ items: [view], nextCursor: null });

  const paused = await call<ExternalToolOutput<"update_subscription">>("update_subscription", {
    requestId: crypto.randomUUID(),
    subscriptionId: created.subscriptionId,
    events: ["progress"],
    paused: true,
  });
  expect(paused).toMatchObject({ events: ["progress"], paused: true, pauseReason: "agent" });
  expect(paused.notDelivered).toHaveLength(eventGroups.length - 1);
  await x.alice.tasks.update(x.task.entityId, { status: "in_progress" });
  expect(await x.items()).toEqual([]);
  const resumed = await call<ExternalToolOutput<"update_subscription">>("update_subscription", {
    requestId: crypto.randomUUID(),
    subscriptionId: created.subscriptionId,
    paused: false,
  });
  expect(resumed).toMatchObject({ paused: false, pauseReason: null });

  const unsubscribe = { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId };
  const deleted = await call("unsubscribe", unsubscribe);
  expect(deleted).toEqual({ deleted: true });
  // The retry finds its stored result, although the subscription is gone.
  expect(await call("unsubscribe", unsubscribe)).toEqual(deleted);
  expect(await call("list_subscriptions", {})).toEqual({ items: [], nextCursor: null });
  const gone = await rejection(
    call("unsubscribe", { ...unsubscribe, requestId: crypto.randomUUID() }),
  );
  expect(gone).toBeInstanceOf(ValidationError);
  expect(gone.message).toContain("list_subscriptions");
  expect((await f.db.select().from(idempotentRequests)).map((row) => row.operation).sort()).toEqual(
    ["subscribe", "subscribe", "unsubscribe", "update_subscription", "update_subscription"],
  );
});

test("the subscription tools are direct tools; search and execute cannot reach the agents' tools of their names", () => {
  for (const apps of [[...coreAppIds], []]) {
    const catalog = externalToolCatalog(apps);
    for (const name of subscriptionTools) {
      expect(catalog.direct.has(name)).toBe(true);
      expect(catalog.server.has(name)).toBe(false);
    }
  }
});
