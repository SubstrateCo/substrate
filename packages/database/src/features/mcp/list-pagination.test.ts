import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { createInterface } from "@substrate/contracts/interfaces";
import { createTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze } from "../../testing/plans";
import { pageStatement, recordQueries, selectsFrom } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { interfaceRepository } from "../interfaces/repository";
import { archiveTable } from "../tables/lifecycle";
import { tablesRepository } from "../tables/repository";
import { mcpInterfaceTools } from "./interfaces";
import { mcpTableTools } from "./tables/tables";
import { beforeEach, expect, test } from "bun:test";

const f = setupDatabase();
const definition = { sources: [], root: { type: "Text", props: { text: "Synthetic" } } };
const identity = () => ({ userId: "alice", organizationId: f.orgA });
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
type ListInput = { query?: string; cursor?: string; limit?: number };
const tableList = (ctx: RepositoryContext, input: ListInput = {}) =>
  mcpTableTools(ctx, identity()).list(mcpTools.list_custom_tables.input.parse(input));
const interfaceList = (ctx: RepositoryContext, input: ListInput = {}) =>
  mcpInterfaceTools(ctx).list(mcpTools.list_interfaces.input.parse(input));

beforeEach(async () => {
  await f.db.insert(organizationApps).values(
    [f.orgA, f.orgB].map((organizationId) => ({
      organizationId,
      appId: "tables" as const,
      enabled: true,
    })),
  );
});

function table(
  ctx: RepositoryContext,
  name: string,
  extra: Partial<Parameters<ReturnType<typeof tablesRepository>["create"]>[0]> = {},
) {
  return tablesRepository(ctx).create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name,
      columns: [{ id: crypto.randomUUID(), name: "Name", type: "text" }],
      ...extra,
    }),
  );
}

function savedInterface(ctx: RepositoryContext, name: string, description = "") {
  return interfaceRepository(ctx).create(
    createInterface.parse({ requestId: crypto.randomUUID(), name, description, definition }),
  );
}

test("table lists filter names, aliases and terms before paging and include archived readable matches", async () => {
  const ctx = context();
  const first = await table(ctx, "Target A");
  const duplicateA = await table(ctx, "Same", { aliases: ["TARGET"] });
  const duplicateB = await table(ctx, "Same", { terms: [{ name: "target", definition: "" }] });
  const last = await table(ctx, "Z", { terms: [{ name: "Other", definition: "The target" }] });
  await archiveTable(ctx, last.entityId, true);
  await table(ctx, "Unrelated");
  await table(context(f.bob), "Target private");
  await table(context(f.outsider, f.orgB), "Target elsewhere");

  const duplicateIds = [duplicateA.entityId, duplicateB.entityId].sort();
  const page = await tableList(ctx, { query: "tArGeT", limit: 2 });
  const next = await tableList(ctx, { query: "tArGeT", limit: 2, cursor: page.nextCursor! });
  // Name order puts both "Same" records before "Target A"; ID breaks the name tie.
  expect([...page.items, ...next.items].map((item) => item.entityId)).toEqual([
    ...duplicateIds,
    first.entityId,
    last.entityId,
  ]);
  expect(next.nextCursor).toBeNull();
  expect(next.items.at(-1)).toMatchObject({ entityId: last.entityId, archived: true });
  expect([...page.items, ...next.items].every((item) => item.columns?.length === 1)).toBe(true);
});

test("table columns depend on total matches, never the current page size or remaining tail", async () => {
  const ctx = context();
  for (let index = 0; index < 5; index++) await table(ctx, `Match ${index}`);
  const small = await tableList(ctx, { query: "Match", limit: 1 });
  expect(small.items).toMatchObject([{ name: "Match 0", columns: [{ name: "Name" }] }]);
  expect(small.nextCursor).not.toBeNull();
  await table(ctx, "Match 5");
  let cursor: string | undefined;
  const ids: string[] = [];
  do {
    const page = await tableList(ctx, { query: "Match", limit: 1, cursor });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.columns).toBeUndefined();
    ids.push(page.items[0]!.entityId);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(new Set(ids).size).toBe(6);

  const narrow = await tableList(ctx, { query: "Match 2", limit: 1 });
  expect(narrow.items).toMatchObject([{ name: "Match 2", columns: [{ name: "Name" }] }]);
  expect(narrow.nextCursor).toBeNull();
});

test("interface lists filter names and descriptions in SQL and keep keyset position after deletion", async () => {
  const ctx = context();
  const a = await savedInterface(ctx, "Same", "TARGET");
  const b = await savedInterface(ctx, "Same", "Target");
  const last = await savedInterface(ctx, "Target Z");
  await interfaceRepository(ctx).archive(last.interfaceId, true);
  await savedInterface(ctx, "Unrelated");
  await savedInterface(context(f.bob), "Target private");
  await savedInterface(context(f.outsider, f.orgB), "Target elsewhere");
  const ids = [a.interfaceId, b.interfaceId].sort();
  const first = await interfaceList(ctx, { query: "target", limit: 1 });
  expect(first.items.map((item) => item.interfaceId)).toEqual([ids[0]!]);
  await interfaceRepository(ctx).archive(ids[0]!, true);
  await interfaceRepository(ctx).delete(ids[0]!);
  const second = await interfaceList(ctx, {
    query: "target",
    limit: 1,
    cursor: first.nextCursor!,
  });
  expect(second.items.map((item) => item.interfaceId)).toEqual([ids[1]!]);
  const end = await interfaceList(ctx, {
    query: "target",
    limit: 1,
    cursor: second.nextCursor!,
  });
  expect(end.items.map((item) => item.interfaceId)).toEqual([last.interfaceId]);
  expect(end.nextCursor).toBeNull();
});

test("list cursors reject changed filters, page size, tool and actor", async () => {
  const ctx = context();
  for (const name of ["First", "Second"]) {
    await table(ctx, name);
    await savedInterface(ctx, name);
  }
  for (const list of [tableList, interfaceList]) {
    const first = await list(ctx, { limit: 1 });
    const cursor = first.nextCursor!;
    for (const input of [
      { limit: 2, cursor },
      { query: "First", limit: 1, cursor },
    ])
      expect(await rejection(list(ctx, input))).toBeInstanceOf(ValidationError);
    expect(await rejection(list(context(f.bob), { limit: 1, cursor }))).toBeInstanceOf(
      ValidationError,
    );
    const otherList = list === tableList ? interfaceList : tableList;
    expect(await rejection(otherList(ctx, { limit: 1, cursor }))).toBeInstanceOf(ValidationError);
  }
});

test("list searches treat percent, underscore and backslash as literal substrings", async () => {
  const ctx = context();
  for (const name of ["A%_\\B", "AxxyB"]) {
    await table(ctx, name);
    await savedInterface(ctx, name);
  }
  for (const list of [tableList, interfaceList]) {
    const page = await list(ctx, { query: "%_\\", limit: 1 });
    expect(page.items.map((item) => item.name)).toEqual(["A%_\\B"]);
    expect(page.nextCursor).toBeNull();
  }
});

test("list pages hydrate at most limit plus one metadata rows and six preview candidates", async () => {
  const ctx = context();
  for (let index = 0; index < 8; index++) {
    await table(ctx, `Match ${index}`);
    await savedInterface(ctx, `Match ${index}`);
  }
  const recorded = recordQueries();
  const reader = new RepositoryContext(recorded.db, ctx.scope);
  for (const [list, relation] of [
    [tableList, "data_tables"],
    [interfaceList, "interfaces"],
  ] as const) {
    recorded.queries.length = 0;
    recorded.parameters.length = 0;
    const first = await list(reader, { query: "Match", limit: 2 });
    expect(first.items.map((item) => item.name)).toEqual(["Match 0", "Match 1"]);
    const statement = pageStatement(recorded, relation);
    const plan = await explainAnalyze(statement.query, statement.parameters);
    // Bound rows returned by SQL, not rows scanned: a substring filter can still scan matches.
    expect(plan["Actual Rows"]).toBeLessThanOrEqual(3);
    if (relation === "data_tables") {
      const probes = recorded.queries
        .map((query, index) => ({ query, parameters: recorded.parameters[index]! }))
        .filter(({ query }) => selectsFrom(query, relation) && query !== statement.query);
      expect(probes).toHaveLength(1);
      const probePlan = await explainAnalyze(probes[0]!.query, probes[0]!.parameters);
      expect(probePlan["Actual Rows"]).toBeLessThanOrEqual(6);
    }
    recorded.queries.length = 0;
    recorded.parameters.length = 0;
    const next = await list(reader, { query: "Match", limit: 2, cursor: first.nextCursor! });
    expect(next.items.map((item) => item.name)).toEqual(["Match 2", "Match 3"]);
    const nextStatement = pageStatement(recorded, relation);
    const nextPlan = await explainAnalyze(nextStatement.query, nextStatement.parameters);
    expect(nextPlan["Actual Rows"]).toBeLessThanOrEqual(3);
  }
});
