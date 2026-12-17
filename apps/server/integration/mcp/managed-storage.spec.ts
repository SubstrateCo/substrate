import { test } from "../test-support/fixtures";
import { managedStorage } from "./managed-storage";
import { connections, createConnection, mutation } from "./managed-support";
import { expect } from "@playwright/test";

test("HTTP credential writes persist only ciphertext in Postgres and rotation replaces the stored generation", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const first = `storage-first-${crypto.randomUUID()}`;
  const second = `storage-second-${crypto.randomUUID()}`;
  const connection = await createConnection(owner.request, {
    auth: "header",
    headerName: "X-Api-Key",
    secret: first,
  });
  const before = managedStorage(owner.organizationId, connection.id);
  expect(before.connection?.encryptedSecret).toEqual(expect.any(String));
  expect(before.connection?.encryptedSecret).not.toBe(first);
  expect(JSON.stringify(before)).not.toContain(first);

  const rotated = await mutation(owner.request, connection.id, "rotate", { secret: second });
  expect(rotated.ok(), await rotated.text()).toBe(true);
  expect(await rotated.json()).toEqual({ success: true, data: { ok: true } });
  const after = managedStorage(owner.organizationId, connection.id);
  expect(after.connection?.encryptedSecret).toEqual(expect.any(String));
  expect(after.connection?.encryptedSecret).not.toBe(before.connection?.encryptedSecret);
  expect(after.connection!.revision).toBeGreaterThan(before.connection!.revision);
  expect(JSON.stringify(after)).not.toContain(first);
  expect(JSON.stringify(after)).not.toContain(second);
  const metadata = JSON.stringify(await connections(owner.request));
  expect(metadata).not.toContain(first);
  expect(metadata).not.toContain(second);
  expect(metadata).not.toContain(after.connection!.encryptedSecret!);

  const removed = await mutation(owner.request, connection.id, "remove");
  expect(removed.ok(), await removed.text()).toBe(true);
  expect(managedStorage(owner.organizationId, connection.id)).toEqual({ grants: [], states: [] });
});
