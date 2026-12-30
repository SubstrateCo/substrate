import { coreAppIds } from "@substrate/contracts/apps";
import type { InterfaceSnapshot, InterfaceSummary } from "@substrate/contracts/interfaces";
import type { TablesWrite } from "@substrate/contracts/tables/input";

import { rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const root = "/api/v1/interfaces";
const headers = { origin: appOrigin };
const read = (actor: Actor, id: string) =>
  actor.request.get(root + "/" + id, { params: { organizationId: actor.organizationId } });

test("published views return safe nodes, reject stale edits and stay private", async ({
  actors: { owner, outsider },
}) => {
  const organizationId = owner.organizationId;
  const data = {
    organizationId,
    requestId: randomUUID(),
    name: "Dinner service",
    definition: {
      root: { type: "Icon", props: { name: "Utensils", label: "Dining room" } },
    },
  };
  await rejected(
    await owner.request.post(root, { headers: { origin: "https://invalid.example" }, data }),
  );
  const created = await result<InterfaceSummary>(await owner.request.post(root, { headers, data }));
  const { interfaceId } = created;
  expect(created).not.toHaveProperty("definition");
  const snapshot = await result<InterfaceSnapshot>(await read(owner, interfaceId));
  expect(snapshot.root.props.name).toBe("Utensils");
  expect(snapshot.canShare).toBe(true);
  await rejected(await read(outsider, interfaceId), ["Dinner service", "Utensils"]);
  const edit = () =>
    owner.request.patch(root, {
      headers,
      data: {
        organizationId,
        requestId: randomUUID(),
        interfaceId,
        expectedVersion: 1,
        name: "Lunch service",
      },
    });
  expect((await result<InterfaceSummary>(await edit())).version).toBe(2);
  expect((await edit()).status()).toBe(409);
});

test("source review and live viewer access control scripted views independently of Interface grants", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const organizationId = owner.organizationId;
  await result(
    await owner.request.patch("/api/v1/organizations/apps", {
      headers,
      data: { organizationId, enabledApps: [...coreAppIds, "tables"] },
    }),
  );
  type TableWrite<T = TablesWrite> = T extends TablesWrite
    ? Omit<T, "organizationId" | "requestId">
    : never;
  const write = (input: TableWrite) =>
    owner.request.post("/api/v1/tables/mutations", {
      headers,
      data: { organizationId, requestId: randomUUID(), ...input },
    });
  const column = randomUUID();
  const { entityId: tableId } = await result<{ entityId: string }>(
    await write({
      action: "createTable",
      name: "Service",
      columns: [{ id: column, name: "Party", type: "text" }],
    }),
  );
  await result(
    await write({
      action: "mutateRows",
      tableId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [column]: "Private booking" } }],
    }),
  );
  const people = await result<{ name: string; entityId: string }[]>(
    await owner.request.get("/api/v1/tables/people", {
      params: { organizationId, tableEntityId: tableId },
    }),
  );
  const actorEntityId = people.find((person) => person.name === member.name)!.entityId;
  const { interfaceId } = await result<InterfaceSummary>(
    await owner.request.post(root, {
      headers,
      data: {
        organizationId,
        requestId: randomUUID(),
        name: "Bookings",
        definition: {
          sources: [{ key: "bookings", tableId, columns: [column] }],
          script: 'return {type:"Text",props:{text:data.bookings[0].values["' + column + '"]}}',
        },
      },
    }),
  );
  const preview = () =>
    owner.request.get(root + "/" + interfaceId + "/share-preview", {
      params: { organizationId, actorEntityId },
    });
  const share = () =>
    owner.request.post(root + "/share", {
      headers,
      data: { organizationId, requestId: randomUUID(), interfaceId, actorEntityId, level: "view" },
    });
  expect(await result(await preview())).toMatchObject({
    ready: false,
    missing: [{ tableId, canGrant: true }],
  });
  await rejected(await share());
  await rejected(await read(member, interfaceId));
  const audience = (entityId: string, open: boolean) =>
    owner.request.post("/api/v1/resource-access", {
      headers,
      data: {
        organizationId,
        entityId,
        expectedWorkspaceLevel: open ? null : "view",
        workspaceLevel: open ? "view" : null,
      },
    });
  await rejected(await audience(interfaceId, true));
  await result(await audience(tableId, true));
  await result(await audience(interfaceId, true));
  expect((await result<InterfaceSnapshot>(await read(member, interfaceId))).root.props.text).toBe(
    "Private booking",
  );
  await result(await audience(tableId, false));
  await rejected(await read(member, interfaceId), ["Private booking", tableId, column]);
  await result(await audience(interfaceId, false));
  await result(await write({ action: "shareTable", tableId, actorEntityId, level: "view" }));
  expect(await result(await preview())).toMatchObject({ ready: true, missing: [] });
  await result(await share());
  const view = await result<InterfaceSnapshot>(await read(member, interfaceId));
  expect(view.root.props.text).toBe("Private booking");
  expect(view.canShare).toBe(false);
  expect(JSON.stringify(view)).not.toContain(column);
  await result(await write({ action: "shareTable", tableId, actorEntityId, level: null }));
  await rejected(await read(member, interfaceId), ["Private booking", tableId, column]);
  await result(
    await owner.request.patch(root, {
      headers,
      data: {
        organizationId,
        requestId: randomUUID(),
        interfaceId,
        expectedVersion: 1,
        definition: {
          sources: [{ key: "bookings", tableId, columns: [column], optional: true }],
          script: 'return {type:"Text",props:{text:data.bookings ? "Loaded" : "Unavailable"}}',
        },
      },
    }),
  );
  expect(await result(await preview())).toMatchObject({
    ready: true,
    missing: [{ tableId, optional: true }],
  });
  const limited = await result<InterfaceSnapshot>(await read(member, interfaceId));
  expect(limited.unavailableSources).toEqual(["bookings"]);
  expect(limited.root.props.text).toBe("Unavailable");
  expect(JSON.stringify(limited)).not.toContain("Private booking");
});
