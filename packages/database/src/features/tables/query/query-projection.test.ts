import { createTable, mutateRows, queryRows, rowValues } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { pageStatement, recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { tablesRepository } from "../repository";
import { tableRows } from "../schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

type QueryPage = Awaited<ReturnType<ReturnType<typeof tablesRepository>["query"]>>;

async function measure(name: string, recorded: ReturnType<typeof recordQueries>, page: QueryPage) {
  const statement = pageStatement(recorded, "table_rows");
  // Replay the exact repository SELECT before Drizzle mapping or hydration. These
  // JSON serialization sizes measure logical results, not PostgreSQL protocol bytes.
  // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
  const parameters = statement.parameters as never[];
  const raw = await f.db.$client.unsafe(statement.query, parameters).values();
  const bytes = Buffer.byteLength(JSON.stringify(raw));
  // The row SELECT puts its JSON values after entity ID, organization, type and table ID.
  const cells = raw.map((row) => rowValues.parse(row[4]));
  type Plan = {
    "Node Type": string;
    "Actual Rows": number;
    "Actual Loops": number;
    "Actual Total Time": number;
    "Shared Hit Blocks": number;
    Plans?: Plan[];
  };
  const nodes = (node: Plan): Omit<Plan, "Plans">[] => [
    {
      "Node Type": node["Node Type"],
      "Actual Rows": node["Actual Rows"],
      "Actual Loops": node["Actual Loops"],
      "Actual Total Time": node["Actual Total Time"],
      "Shared Hit Blocks": node["Shared Hit Blocks"],
    },
    ...(node.Plans ?? []).flatMap(nodes),
  ];
  const executionTimes: number[] = [];
  let planNodes: Omit<Plan, "Plans">[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const plan = await f.db.$client.unsafe(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.query}`,
      parameters,
    );
    const explain = plan[0]!["QUERY PLAN"][0];
    executionTimes.push(explain["Execution Time"]);
    planNodes = nodes(explain.Plan).filter((node) =>
      ["Limit", "Result", "Sort", "Aggregate", "Function Scan"].includes(node["Node Type"]),
    );
  }
  console.log(
    "table projection measurement",
    JSON.stringify({
      name,
      databaseRows: raw.length,
      serializedDatabaseBytes: bytes,
      databaseCells: cells.reduce((count, values) => count + Object.keys(values).length, 0),
      apiRows: page.rows.length,
      serializedApiBytes: Buffer.byteLength(JSON.stringify(page)),
      queries: recorded.queries.length,
      medianExecutionMs: executionTimes.toSorted((a, b) => a - b)[2],
      executionTimes,
      plan: planNodes,
    }),
  );
  return { raw, cells, bytes, statement };
}

test("requested cells stay inside the database projection while hidden cells filter and sort pages", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repo = tablesRepository(ctx);
  const column = (name: string, type: "text" | "number" | "checkbox") => ({
    id: crypto.randomUUID(),
    name,
    type,
  });
  const title = column("Title", "text");
  const rank = column("Hidden rank", "number");
  const filter = column("Hidden filter", "number");
  const emptyText = column("Empty", "text");
  const missing = column("Missing", "text");
  const zero = column("Zero", "number");
  const unchecked = column("Unchecked", "checkbox");
  const actor = { id: crypto.randomUUID(), name: "Owner", type: "actor", multiple: true };
  const reference = {
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
    multiple: true,
  };
  const hidden = Array.from({ length: 20 }, (_, i) => column(`Hidden ${i}`, "text"));
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Wide projection",
      columns: [
        title,
        rank,
        filter,
        emptyText,
        missing,
        zero,
        unchecked,
        actor,
        reference,
        ...hidden,
      ],
    }),
  );
  const project = await recordFixtures.project(ctx);
  const written = await repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      mutations: Array.from({ length: 12 }, (_, i) => ({
        action: "create",
        values: {
          [title.id]: `Row ${i}`,
          [rank.id]: i,
          [filter.id]: i % 2,
          [emptyText.id]: "",
          [zero.id]: 0,
          [unchecked.id]: false,
          [actor.id]: [f.alice],
          [reference.id]: [project.entityId],
          ...Object.fromEntries(hidden.map((item) => [item.id, "hidden-payload-".repeat(500)])),
        },
      })),
    }),
  );
  const columnIds: string[] = [
    title.id,
    emptyText.id,
    missing.id,
    zero.id,
    unchecked.id,
    actor.id,
    reference.id,
  ];
  const input = queryRows.parse({
    tableId: table.entityId,
    columnIds,
    filters: [{ fieldId: filter.id, operator: "eq", value: 1 }],
    sort: { fieldId: rank.id, direction: "desc" },
    limit: 3,
  });
  const recorded = recordQueries();
  const measured = tablesRepository(
    new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const page = await measured.query(input);
  const { raw, cells, bytes } = await measure("wide subset", recorded, page);
  for (const [name, ids] of [
    ["wide original", undefined],
    ["wide explicit all", table.columns.map((column) => column.id).toReversed()],
  ] as const) {
    const baseline = recordQueries();
    const baselineRepo = tablesRepository(
      new RepositoryContext(baseline.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    );
    const fullPage = await baselineRepo.query({ ...input, columnIds: ids });
    const full = await measure(name, baseline, fullPage);
    expect(full.statement.query).not.toContain("jsonb_object_agg");
    expect(fullPage.rows).toEqual(
      fullPage.rows.map((row) => ({
        ...row,
        values: written.rows.find((writtenRow) => writtenRow.entityId === row.entityId)!.values,
      })),
    );
    expect(full.bytes).toBeGreaterThan(600_000);
  }
  const all = await repo.query({ ...input, columnIds: undefined, limit: 100 });
  const expected = all.rows.map((row) => ({
    ...row,
    values: Object.fromEntries(Object.entries(row.values).filter(([id]) => columnIds.includes(id))),
  }));
  expect(page.rows).toEqual(expected.slice(0, 3));
  expect(page.rows.map((row) => row.title)).toEqual(["Row 11", "Row 9", "Row 7"]);
  expect(page.nextCursor).not.toBeNull();
  const next = await measured.query({ ...input, cursor: page.nextCursor! });
  expect(next.rows).toEqual(expected.slice(3));
  expect(next.nextCursor).toBeNull();
  expect(next.rows.map((row) => row.title)).toEqual(["Row 5", "Row 3", "Row 1"]);
  expect(page.rows[0]!.values).toEqual({
    [title.id]: "Row 11",
    [emptyText.id]: "",
    [zero.id]: 0,
    [unchecked.id]: false,
    [actor.id]: [f.alice],
    [reference.id]: [{ entityId: project.entityId, entityType: "project", title: project.title }],
  });
  const empty = await repo.query({ ...input, columnIds: [] });
  expect(empty.rows).toEqual(page.rows.map((row) => ({ ...row, values: {} })));
  expect((await repo.getRow(table.entityId, written.rows[0]!.entityId)).values[hidden[0]!.id]).toBe(
    "hidden-payload-".repeat(500),
  );
  expect(raw).toHaveLength(4); // Three rows and the pagination lookahead, not expanded cells.
  expect(cells).toHaveLength(4);
  expect(
    cells.every(
      (values) =>
        Object.keys(values).length === 4 &&
        Object.keys(values).every((id) => columnIds.includes(id)),
    ),
  ).toBe(true);
  expect(JSON.stringify(raw)).not.toContain("hidden-payload-");
  expect(bytes).toBeLessThan(5_000);
});

test("explicit all-column queries use the original narrow-row SELECT and keep missing cells absent", async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const repo = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const title = { id: crypto.randomUUID(), name: "Title", type: "text" };
  const number = { id: crypto.randomUUID(), name: "Number", type: "number" };
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Narrow",
      columns: [title, number],
    }),
  );
  await repo.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      mutations: Array.from({ length: 12 }, (_, i) => ({
        action: "create",
        values: i % 2 ? { [title.id]: `Row ${i}`, [number.id]: i } : { [title.id]: `Row ${i}` },
      })),
    }),
  );
  const input = queryRows.parse({ tableId: table.entityId, limit: 10 });
  const pages: QueryPage[] = [];
  const statements: string[] = [];
  for (const [name, ids] of [
    ["narrow original", undefined],
    ["narrow explicit all", [number.id, title.id]],
  ] as const) {
    const recorded = recordQueries();
    const measured = tablesRepository(
      new RepositoryContext(recorded.db, { organizationId: f.orgA, actorEntityId: f.alice }),
    );
    const page = await measured.query({ ...input, columnIds: ids ? [...ids] : undefined });
    const result = await measure(name, recorded, page);
    pages.push(page);
    statements.push(result.statement.query);
    expect(result.statement.query).not.toContain("jsonb_object_agg");
  }
  expect(statements[1]).toBe(statements[0]);
  expect(pages[1]!.rows).toEqual(pages[0]!.rows);
  expect(pages[1]!.rows.some((row) => !Object.hasOwn(row.values, number.id))).toBe(true);

  // Even unexpected stored keys must stay out of an explicitly requested schema.
  const unknownId = crypto.randomUUID();
  await f.db
    .update(tableRows)
    .set({
      values: sql`${tableRows.values} || ${JSON.stringify({ [unknownId]: "not requested" })}::jsonb`,
    })
    .where(eq(tableRows.tableEntityId, table.entityId));
  const explicit = await repo.query({ ...input, columnIds: [title.id, number.id] });
  expect(explicit.rows).toEqual(pages[0]!.rows);
});
