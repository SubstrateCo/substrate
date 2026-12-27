import type { AgentCatalog } from "@substrate/contracts/agents";
import { isExternalKey } from "@substrate/contracts/external-assistants";
import type { Committed } from "@substrate/database";
import {
  authenticateExternalKey,
  externalAssistantRepositories,
  hashExternalKey,
} from "@substrate/database/external-assistants";
import { apikey, session } from "@substrate/database/schema";

import { createRepositories } from "../../../../../packages/database/src/repositories";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { committedMutation } from "../../shared/committed";
import { serviceResult } from "../../shared/service-result";
import { scopeFixture } from "../../test-support";
import { createAgentService } from "../agents/service";
import { createExternalAssistantService } from "./service";
import { testKeyIssuer } from "./test-support";
import { defaultKeyHasher } from "@better-auth/api-key";
import { expect, test } from "bun:test";

const f = setupDatabase();
const serverUrl = "https://api.example.test";

/** The agents' service for the assistants' settings, and the assistants' for their keys. */
function serviceFixture() {
  const published: string[] = [];
  const publish = async <T>(committed: Committed<T>) => {
    published.push(...committed.hints.map((hint) => hint.domain));
    return committed.result;
  };
  const mutate = committedMutation(publish);
  const agents = createAgentService({ publish, apiURL: serverUrl });
  const keys = createExternalAssistantService({
    publish,
    assistants: externalAssistantRepositories(f.db),
    issueKey: testKeyIssuer(f.db),
  });
  const external = (catalog: AgentCatalog) =>
    catalog.agents.flatMap((agent) => (agent.kind === "external" ? [agent] : []));
  const service = {
    create: (
      scope: Parameters<typeof agents.createExternalAgent>[0],
      input: Parameters<typeof agents.createExternalAgent>[1],
    ) => serviceResult(() => agents.createExternalAgent(scope, input)),
    list: async (scope: Parameters<typeof agents.listAgents>[0]) => {
      const catalog = await agents.listAgents(scope);
      return { assistants: external(catalog), serverUrl: catalog.serverUrl };
    },
    update: (
      scope: Parameters<typeof agents.listAgents>[0],
      input: Parameters<typeof scope.owner.agents.updateAgent>[0],
    ) => mutate(() => scope.owner.agents.updateAgent(input)),
    remove: (scope: Parameters<typeof agents.listAgents>[0], id: string) =>
      mutate(() => scope.owner.agents.deleteAgent(id)),
    issueKey: keys.issueKey,
  };
  return { service, published };
}

async function scopeOf(userId: string) {
  return {
    ...scopeFixture(),
    userId,
    organizationId: f.orgA,
    owner: await createRepositories(f.db).forOwnerSession({ userId, organizationId: f.orgA }),
  };
}

function data<T>(result: { success: true; data: T } | { success: false }): T {
  if (!result.success) throw new Error("Expected a successful result.");
  return result.data;
}

test("an owner creates, lists, updates, keys and deletes an assistant, and each write publishes", async () => {
  await f.verifyEmails();
  const { service, published } = serviceFixture();
  const alice = await scopeOf("alice");
  const created = data(await service.create(alice, { provider: "muse", name: "Muse" }));
  if (created.kind !== "external") throw new Error("Not an external agent.");
  expect(published).toContain("agents");
  expect(await service.list(alice)).toEqual({ assistants: [created], serverUrl });

  published.length = 0;
  const updated = data(
    await service.update(alice, { id: created.id, label: "Work account", enabled: false }),
  );
  expect(updated).toMatchObject({ id: created.id, label: "Work account", enabled: false });
  expect(published).toContain("agents");

  published.length = 0;
  data(await service.update(alice, { id: created.id, enabled: true }));
  expect(published).toContain("agents");
  published.length = 0;
  const first = data(await service.issueKey(alice, created.id));
  expect(published).toContain("agents");
  expect(isExternalKey(first.key)).toBe(true);
  expect(await authenticateExternalKey(f.db, first.key)).toMatchObject({ assistantId: created.id });
  published.length = 0;
  const second = data(await service.issueKey(alice, created.id));
  expect(published).toContain("agents");
  expect(second.key).not.toBe(first.key);
  // Only the newest key is live: the old one is refused at once.
  expect(await authenticateExternalKey(f.db, first.key)).toBeNull();
  expect(await authenticateExternalKey(f.db, second.key)).toMatchObject({
    assistantId: created.id,
  });
  // The plugin stores the key's hash, which is ours, and the start the owner sees again.
  const stored = await f.db.select({ key: apikey.key, start: apikey.start }).from(apikey);
  expect(stored).toEqual([
    { key: await defaultKeyHasher(second.key), start: `sbx_${second.keyPrefix}` },
  ]);
  expect(hashExternalKey(second.key)).toBe(stored[0]!.key);
  // The list shows the key's start, creation and last use, and never the whole key.
  const [listed] = (await service.list(alice)).assistants;
  expect(listed!.connection).toMatchObject({
    keyPrefix: second.keyPrefix,
    keyCreatedAt: expect.any(String),
    lastSeenAt: expect.any(String),
  });
  expect(JSON.stringify(listed)).not.toContain(second.key);
  // A key never stands in for a session.
  expect(await f.db.select().from(session)).toEqual([]);

  published.length = 0;
  expect(data(await service.remove(alice, created.id))).toBeNull();
  expect(published).toContain("agents");
  expect(await authenticateExternalKey(f.db, second.key)).toBeNull();
  expect(await f.db.select().from(apikey)).toEqual([]);
  expect(await service.list(alice)).toEqual({ assistants: [], serverUrl });
});

test("another member cannot change, key or delete an owner's assistant and learns nothing more than for a missing one", async () => {
  await f.verifyEmails();
  const { service, published } = serviceFixture();
  const created = data(
    await service.create(await scopeOf("alice"), { provider: "muse", name: "Muse" }),
  );
  published.length = 0;
  const bob = await scopeOf("bob");
  const missing = crypto.randomUUID();

  const notFound = await service.update(bob, { id: missing, name: "Mine" });
  expect(notFound).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(await service.update(bob, { id: created.id, name: "Mine" })).toEqual(notFound);
  expect(await service.issueKey(bob, created.id)).toEqual(await service.issueKey(bob, missing));
  expect(await service.remove(bob, created.id)).toEqual(await service.remove(bob, missing));
  expect(await service.list(bob)).toEqual({ assistants: [], serverUrl });
  expect(published).toEqual([]);
  // No key was created for another person's assistant.
  expect(await f.db.select().from(apikey)).toEqual([]);

  const [kept] = (await service.list(await scopeOf("alice"))).assistants;
  expect(kept).toMatchObject({ id: created.id, name: "Muse", enabled: true });
});
