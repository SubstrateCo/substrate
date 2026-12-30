import type { TablesWrite } from "@substrate/contracts/tables/input";

import { concurrently, rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

type TableWrite<T = TablesWrite> = T extends TablesWrite ? Omit<T, "organizationId"> : never;
const write = (actor: Actor, data: TableWrite, origin = appOrigin) =>
  actor.request.post("/api/v1/tables/mutations", {
    headers: { origin },
    data: { ...data, organizationId: actor.organizationId },
  });
const read = (actor: Actor, tableId: string) =>
  actor.request.get("/api/v1/tables/table", {
    params: { organizationId: actor.organizationId, tableId },
  });

test("Tables enforces app, origin, inherited access and versioned HTTP mutations", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const apps = (enabled: boolean) =>
    owner.request.patch("/api/v1/organizations/apps", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        enabledApps: [
          "messages",
          "contacts",
          "agents",
          "files",
          "tasks",
          ...(enabled ? ["tables"] : []),
        ],
      },
    });
  await result(await apps(true));
  const number = randomUUID();
  const created = await result<{ entityId: string }>(
    await write(owner, {
      action: "createTable",
      requestId: randomUUID(),
      name: "Private budget",
      columns: [
        { id: number, name: "Budget", type: "number", format: "currency", currency: "USD" },
      ],
    }),
  );
  const [, people] = await Promise.all([
    (async () => result(await read(owner, created.entityId)))(),
    (async () =>
      result<{ entityId: string; name: string }[]>(
        await owner.request.get("/api/v1/tables/people", {
          params: { organizationId: owner.organizationId, tableEntityId: created.entityId },
        }),
      ))(),
    concurrently(
      async () => rejected(await read(member, created.entityId), ["Private budget"]),
      async () => rejected(await read(outsider, created.entityId), ["Private budget"]),
    ),
  ]);
  const person = people.find((actor) => actor.name === member.name)!;
  const audience = (actor: Actor, workspaceLevel: string | null, origin = appOrigin) =>
    actor.request.post("/api/v1/resource-access", {
      headers: { origin },
      data: {
        organizationId: actor.organizationId,
        entityId: created.entityId,
        expectedWorkspaceLevel: null,
        workspaceLevel,
      },
    });
  await rejected(await audience(owner, "owner"));
  await rejected(await audience(owner, "comment"));
  expect((await audience(owner, "edit", "https://untrusted.example.test")).status()).toBe(403);
  await rejected(await audience(outsider, "view"), ["Private budget"]);
  await rejected(await read(member, created.entityId), ["Private budget"]);
  await result(
    await write(owner, {
      action: "shareTable",
      requestId: randomUUID(),
      tableId: created.entityId,
      actorEntityId: person.entityId,
      level: "view",
    }),
  );
  await result(await read(member, created.entityId));
  const add = {
    action: "mutateRows" as const,
    requestId: randomUUID(),
    tableId: created.entityId,
    expectedSchemaVersion: 1,
    mutations: [{ action: "create" as const, values: { [number]: 12.345 } }],
  };
  await concurrently(
    async () => rejected(await write(member, add)),
    async () =>
      expect((await write(owner, add, "https://untrusted.example.test")).status()).toBe(403),
    async () =>
      expect(
        (
          await anonymous.post("/api/v1/tables/mutations", {
            headers: { origin: appOrigin },
            data: { ...add, organizationId: owner.organizationId },
          })
        ).status(),
      ).toBe(401),
  );
  const first = await result<{
    rows: { entityId: string; version: number; values: Record<string, number> }[];
  }>(await write(owner, add));
  expect((await result<typeof first>(await write(owner, add))).rows).toEqual(first.rows);
  await result(
    await write(owner, {
      action: "shareTable",
      requestId: randomUUID(),
      tableId: created.entityId,
      actorEntityId: person.entityId,
      level: "edit",
    }),
  );
  const row = first.rows[0]!;
  const patch = {
    action: "mutateRows" as const,
    requestId: randomUUID(),
    tableId: created.entityId,
    expectedSchemaVersion: 1,
    mutations: [
      {
        action: "update" as const,
        rowId: row.entityId,
        expectedVersion: 1,
        set: { [number]: 100.125 },
      },
    ],
  };
  await result(await write(member, patch));
  expect((await write(owner, { ...patch, requestId: randomUUID() })).status()).toBe(409);
  const query = await owner.request.post("/api/v1/tables/query", {
    headers: { origin: appOrigin },
    data: {
      organizationId: owner.organizationId,
      tableId: created.entityId,
      filters: [{ fieldId: number, operator: "gt", value: 100 }],
      sort: { fieldId: number, direction: "desc" },
    },
  });
  expect((await result<typeof first>(query)).rows[0]!.values[number]).toBe(100.125);
  const rename = {
    action: "updateTable" as const,
    requestId: randomUUID(),
    tableId: created.entityId,
    expectedSchemaVersion: 1,
    name: "Forecast",
  };
  await rejected(await write(member, rename));
  await rejected(await audience(member, "edit"));
  expect(await result(await write(owner, rename))).toMatchObject({
    name: "Forecast",
    schemaVersion: 2,
  });
  await result(await apps(false));
  await concurrently(
    async () => rejected(await read(owner, created.entityId), ["Forecast"]),
    async () => rejected(await write(owner, add)),
    async () =>
      rejected(
        await owner.request.get("/api/v1/tables", {
          params: { organizationId: owner.organizationId },
        }),
        ["Forecast"],
      ),
    async () =>
      rejected(
        await owner.request.get("/api/v1/tables/row", {
          params: { organizationId: owner.organizationId, rowId: row.entityId },
        }),
      ),
    async () =>
      rejected(
        await owner.request.get("/api/v1/tables/people", {
          params: { organizationId: owner.organizationId, tableEntityId: created.entityId },
        }),
      ),
    async () =>
      rejected(
        await owner.request.post("/api/v1/tables/query", {
          headers: { origin: appOrigin },
          data: { organizationId: owner.organizationId, tableId: created.entityId },
        }),
      ),
  );
});
