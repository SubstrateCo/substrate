import { isExternalKey } from "@substrate/contracts/external-assistants";
import type { Committed } from "@substrate/database";
import { externalAssistantRepositories } from "@substrate/database/external-assistants";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createExternalAssistantService } from "./service";
import { expect, test } from "bun:test";

const f = setupDatabase();
const serverUrl = "https://api.example.test";

function serviceFixture() {
  const published: string[] = [];
  const service = createExternalAssistantService({
    publish: async <T>(committed: Committed<T>) => {
      published.push(...committed.hints.map((hint) => hint.domain));
      return committed.result;
    },
    assistants: externalAssistantRepositories(f.db),
    apiURL: serverUrl,
  });
  return { service, published };
}

const scopeOf = (userId: string) => ({ ...scopeFixture(), userId, organizationId: f.orgA });

function data<T>(result: { success: true; data: T } | { success: false }): T {
  if (!result.success) throw new Error("Expected a successful result.");
  return result.data;
}

test("an owner creates, lists, updates, keys and deletes an assistant, and each write publishes", async () => {
  const { service, published } = serviceFixture();
  const alice = scopeOf("alice");
  const created = data(await service.create(alice, { provider: "muse", name: "Muse" }));
  expect(published).toContain("agents");
  expect(data(await service.list(alice))).toEqual({ assistants: [created], serverUrl });

  const updated = data(
    await service.update(alice, { id: created.id, label: "Work account", enabled: false }),
  );
  expect(updated).toMatchObject({ id: created.id, label: "Work account", enabled: false });

  const first = data(await service.issueKey(alice, created.id));
  const second = data(await service.issueKey(alice, created.id));
  expect(isExternalKey(first.key)).toBe(true);
  expect(second.key).not.toBe(first.key);
  // Only the newest key is live, and the list never carries a whole key.
  const [listed] = data(await service.list(alice)).assistants;
  expect(listed!.connection.keyPrefix).toBe(second.keyPrefix);
  expect(JSON.stringify(listed)).not.toContain(second.key);

  published.length = 0;
  expect(data(await service.remove(alice, created.id))).toBeNull();
  expect(published).toContain("agents");
  expect(data(await service.list(alice))).toEqual({ assistants: [], serverUrl });
});

test("another member cannot change, key or delete an owner's assistant and learns nothing more than for a missing one", async () => {
  const { service, published } = serviceFixture();
  const created = data(await service.create(scopeOf("alice"), { provider: "muse", name: "Muse" }));
  published.length = 0;
  const bob = scopeOf("bob");
  const missing = crypto.randomUUID();

  const notFound = await service.update(bob, { id: missing, name: "Mine" });
  expect(notFound).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  expect(await service.update(bob, { id: created.id, name: "Mine" })).toEqual(notFound);
  expect(await service.issueKey(bob, created.id)).toEqual(await service.issueKey(bob, missing));
  expect(await service.remove(bob, created.id)).toEqual(await service.remove(bob, missing));
  expect(data(await service.list(bob))).toEqual({ assistants: [], serverUrl });
  expect(published).toEqual([]);

  const [kept] = data(await service.list(scopeOf("alice"))).assistants;
  expect(kept).toEqual(created);
});
