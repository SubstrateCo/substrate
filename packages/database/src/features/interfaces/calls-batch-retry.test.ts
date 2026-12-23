import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { createInterface, updateInterface } from "@substrate/contracts/interfaces/definition";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { idempotentRequests } from "../../core/requests/schema";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { unexpectedFileReader } from "../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { companiesRepository } from "../contacts/companies";
import { executeInterfaceCall } from "./calls";
import { interfacesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId: string) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const interfaces = () => interfacesRepository(context(f.alice));

beforeEach(async () => {
  await f.db.insert(organizationApps).values({
    organizationId: f.orgA,
    appId: "interfaces",
    enabled: true,
  });
  await f.verifyEmails();
});

function createBoard() {
  return interfaces().create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Customers",
      definition: { spec: { root: "page", elements: { page: { type: "Separator" } } } },
    }),
  );
}

async function setup() {
  const board = await createBoard();
  await interfaces().share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const call = {
    organizationId: f.orgA,
    interfaceId: board.entityId,
    version: 1,
    tool: "create_companies" as const,
    input: {
      requestId: crypto.randomUUID(),
      records: [{ name: "First company" }, { name: "Second company" }],
    },
  };
  const run = (value: Parameters<typeof executeInterfaceCall>[2] = call, userId = "bob") =>
    executeInterfaceCall(f.db, { userId, organizationId: f.orgA }, value, unexpectedFileReader);
  return { board, call, run };
}

test("an interface batch creates distinct companies once and replays its one stored result", async () => {
  const { call, run } = await setup();
  const first = await run();
  const result = mcpTools.create_companies.output.parse(first.result);
  const ids = result.records.map((record) => record.recordId);
  expect(new Set(ids).size).toBe(2);
  expect(result.records.map((record) => record.detail.record.name)).toEqual([
    "First company",
    "Second company",
  ]);
  await companiesRepository(context(f.bob)).updateCompany(ids[0]!, { name: "Renamed later" });

  const replay = await run();
  expect(replay.result).toEqual(first.result);
  expect(replay.hints).toEqual([]);
  expect(await companiesRepository(context(f.bob)).listCompanies()).toHaveLength(2);
  const receipts = await f.db
    .select()
    .from(idempotentRequests)
    .where(eq(idempotentRequests.requestId, call.input.requestId));
  expect(receipts).toMatchObject([
    {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      operation: "interface:create_companies",
      result: first.result,
    },
  ]);
  const created = await f.db
    .select({ actorEntityId: entityActivity.actorEntityId })
    .from(entityActivity)
    .where(and(inArray(entityActivity.entityId, ids), eq(entityActivity.action, "created")));
  expect(created).toEqual([{ actorEntityId: f.bob }, { actorEntityId: f.bob }]);
});

test("changing a batch under the same request ID conflicts without creating more records", async () => {
  const { call, run } = await setup();
  await run();
  expect(
    await rejection(
      run({ ...call, input: { ...call.input, records: [{ name: "Different company" }] } }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    (await companiesRepository(context(f.bob)).listCompanies())
      .map((company) => company.name)
      .sort(),
  ).toEqual(["First company", "Second company"]);
});

test.each(["interface", "version"] as const)(
  "a batch request cannot be reused for another %s",
  async (scope) => {
    const { board, call, run } = await setup();
    await run(call, "alice");
    if (scope === "interface") {
      const other = await createBoard();
      expect(
        await rejection(run({ ...call, interfaceId: other.entityId }, "alice")),
      ).toBeInstanceOf(ConflictError);
    } else {
      await interfaces().update(
        updateInterface.parse({
          requestId: crypto.randomUUID(),
          interfaceId: board.entityId,
          expectedVersion: 1,
          name: "Customers v2",
        }),
      );
      expect(await rejection(run({ ...call, version: 2 }, "alice"))).toBeInstanceOf(ConflictError);
    }
    expect(await companiesRepository(context(f.alice)).listCompanies()).toHaveLength(2);
  },
);

test("batch receipts belong to the signed-in viewer, not the interface author", async () => {
  const { call, run } = await setup();
  const bob = mcpTools.create_companies.output.parse((await run()).result);
  const alice = mcpTools.create_companies.output.parse((await run(call, "alice")).result);
  expect(new Set([...bob.records, ...alice.records].map((record) => record.recordId)).size).toBe(4);
  expect(await companiesRepository(context(f.alice)).listCompanies()).toHaveLength(4);
  expect((await run()).result).toEqual(bob);
});

test("batch replay still requires the interface, an existing version and its enabled app", async () => {
  const { board, call, run } = await setup();
  await run();
  expect(await rejection(run({ ...call, version: 9 }))).toBeInstanceOf(ValidationError);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "interfaces")),
    );
  expect(await rejection(run())).toBeInstanceOf(AppDisabledError);
  await f.db
    .update(organizationApps)
    .set({ enabled: true })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "interfaces")),
    );
  await interfaces().share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: null,
  });
  expect(await rejection(run())).toBeInstanceOf(AccessDeniedError);
});

test("batch replay checks access to every created record", async () => {
  const { call, run } = await setup();
  const create = {
    ...call,
    tool: "create_projects" as const,
    input: {
      requestId: crypto.randomUUID(),
      records: [{ name: "First project" }, { name: "Second project" }],
    },
  };
  const first = await run(create);
  const result = mcpTools.create_projects.output.parse(first.result);
  expect((await run(create)).result).toEqual(first.result);
  const secondId = result.records[1]!.recordId;
  await f.forActor(f.bob).projects.share(secondId, f.alice, "owner");
  await f.forActor(f.alice).projects.revoke(secondId, f.bob);
  expect(await rejection(run(create))).toBeInstanceOf(AccessDeniedError);
  expect((await f.forActor(f.alice).projects.get(secondId)).name).toBe("Second project");
});
