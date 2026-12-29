import { createTable, updateTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { fieldColumnName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { ConflictError } from "../../../errors";
import { freshDatabase } from "../../../testing/database/database";
import { tablesRepository } from "../repository";
import { tableStorage } from "./rows";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { sql } from "drizzle-orm";
import { z } from "zod";

const ids = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
];
const first = { id: ids[0]!, name: "Original" };
type State = { revision: number; fields: (typeof first)[] };
type Action = State & { op: "save" | "abort" | "stale" };

async function open() {
  const f = await freshDatabase();
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repo = tablesRepository(ctx);
  const { entityId: tableId } = await repo.create(
    createTable.parse({
      name: "Ledger",
      requestId: crypto.randomUUID(),
      columns: [{ ...first, type: "text" }],
    }),
  );
  await repo.mutate({
    tableId,
    expectedSchemaVersion: 1,
    requestId: crypto.randomUUID(),
    mutations: [{ action: "create", values: { [first.id]: "Kept" } }],
  });
  return { ctx, repo, tableId };
}

type Snapshot = State & { cells: Record<string, string | null> };
const textCell = z.string().nullable();
const storage = host<Awaited<ReturnType<typeof open>>, Action, string, Snapshot>({
  open,
  async act({ ctx, tableId }, { fields, revision, op }) {
    const abort = new Error("Abort schema change");
    try {
      await ctx.transaction(async (tx) => {
        await tablesRepository(tx).update(
          updateTable.parse({
            tableId,
            requestId: crypto.randomUUID(),
            expectedSchemaVersion: revision,
            columns: fields.map((field) => ({ ...field, type: "text" })),
          }),
        );
        if (op === "abort") throw abort;
      });
      return "saved";
    } catch (error) {
      if (error === abort) return "aborted";
      if (error instanceof ConflictError) return "conflict";
      throw error;
    }
  },
  async observe({ ctx, repo, tableId }) {
    const { columns, schemaVersion } = await repo.get(tableId);
    const { table } = tableStorage(ctx.scope.organizationId, tableId);
    const [row] = await ctx.db.execute(sql`SELECT * FROM ${table}`);
    const cells: Snapshot["cells"] = {};
    for (const [key, value] of Object.entries(row!)) {
      if (!key.startsWith("f_")) continue;
      cells[key] = textCell.parse(value);
    }
    return {
      revision: schemaVersion,
      fields: columns.map(({ id, name }) => ({ id, name })),
      cells,
    };
  },
});

export default test<Action, State, { storage: typeof storage }>({
  id: "table-column-publication",
  hosts: { storage },
  maxSteps: 8,
  state: () => ({ revision: 1, fields: [first] }),
  choices({ state: { revision, fields } }) {
    const next = ids[fields.length];
    const renamed = fields.map((field, i) => (i ? field : { ...field, name: `Label ${revision}` }));
    const options = [choice<Action>({ op: "save", fields: renamed, revision })];
    if (fields.length > 1)
      options.push(choice<Action>({ op: "save", fields: [...fields].reverse(), revision }));
    if (revision > 1)
      options.push(choice<Action>({ op: "stale", fields: renamed, revision: revision - 1 }));
    if (next) {
      const added = [{ id: next, name: `Field ${fields.length}` }, ...fields];
      options.push(
        choice<Action>({ op: "save", fields: added, revision }),
        choice<Action>({ op: "abort", fields: added, revision }),
      );
    }
    return options;
  },
  act(w, action) {
    w.hosts.storage.send(action);
  },
  reply({ state }, { action }, result) {
    if (action.op === "abort") return expect(result, "rollback").toEqual("aborted");
    if (action.op === "stale") return expect(result, "stale-schema").toEqual("conflict");
    expect(result, "published").toEqual("saved");
    state.revision++;
    state.fields = action.fields;
  },
  check({ snapshots, state }) {
    const cells = Object.fromEntries(
      state.fields.map(({ id }) => [fieldColumnName(id), id === first.id ? "Kept" : null]),
    );
    expect(snapshots.storage, "column-order-and-physical-values").toEqual({
      revision: state.revision,
      fields: [...state.fields],
      cells,
    });
  },
});
