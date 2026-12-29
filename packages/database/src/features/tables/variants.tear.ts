import { createTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ConflictError } from "../../errors";
import { freshDatabase } from "../../testing/database/database";
import { publishVariantCatalog } from "../objects";
import { objectVariantRecords } from "../objects/variants/schema";
import { tablesRepository } from "./repository";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

async function open() {
  const f = await freshDatabase();
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const repo = tablesRepository(ctx);
  const field = crypto.randomUUID();
  const { entityId: tableId } = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Scores",
      columns: [{ id: field, name: "Score", type: "number" }],
    }),
  );
  const id = crypto.randomUUID();
  await publishVariantCatalog(ctx, { objectKey: "table_row", scopeId: tableId }, 0, {
    defaultVariantId: id,
    variants: [{ id, name: "Score", fields: [{ fieldId: field, defaultValue: 0 }] }],
    lifecycles: [],
  });
  const ids: string[] = [];
  return { ctx, repo, tableId, field, ids };
}

type Row = { score: number; version: number; selection: number };
type Action = { op: "append" | "edit" | "noop" | "stale" | "abort"; rows: Row[] };
type App = Awaited<ReturnType<typeof open>>;
type Snapshot = { count: number; selections: number; rows: readonly Row[] };

const table = host<App, Action, string, Snapshot>({
  open,
  async act({ ctx, tableId, ids, field }, { op, rows }) {
    const abort = new Error("Rollback mixed batch");
    try {
      const result = await ctx.transaction(async (tx) => {
        const updates = rows.map(({ version, selection, score }, i) => ({
          action: "update" as const,
          rowId: ids[i]!,
          expectedVersion: version,
          set: { [field]: op === "noop" ? score : score + i + 1 },
          clear: [],
          variant: {
            expectedRevision: 1,
            expectedVersion: op === "stale" && i === rows.length - 1 ? selection - 1 : selection,
          },
        }));
        const result = await tablesRepository(tx).mutate({
          tableId,
          expectedSchemaVersion: 1,
          requestId: crypto.randomUUID(),
          mutations:
            op === "edit" || op === "noop"
              ? updates
              : [{ action: "create", values: {} }, ...updates],
        });
        if (op === "abort") throw abort;
        return result;
      });
      if (op === "append") ids.push(result.rows[0]!.entityId);
      return "saved";
    } catch (error) {
      if (error === abort) return "aborted";
      if (error instanceof ConflictError) return "conflict";
      throw error;
    }
  },
  async observe({ ctx, tableId, repo, ids, field }) {
    const { rows } = await repo.query({ tableId, filters: [], sort: null, limit: 50 });
    const stored = await ctx.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.scopeId, tableId));
    return {
      count: (await repo.get(tableId)).rowCount,
      selections: stored.length,
      rows: ids.map((id) => {
        const row = rows.find((item) => item.entityId === id)!;
        return {
          version: row.version,
          score: Number(row.values[field]),
          selection: stored.find((item) => item.entityId === id)!.version,
        };
      }),
    };
  },
});

export default test<Action, { rows: Row[] }, { table: typeof table }>({
  id: "table-variant-batches",
  hosts: { table },
  maxSteps: 10,
  state: () => ({ rows: [] }),
  choices({ state }) {
    const ops: Action["op"][] = ["append"];
    if (state.rows.length) ops.push("edit", "noop", "stale", "abort");
    return ops.map((op) => choice<Action>({ op, rows: state.rows.map((row) => ({ ...row })) }));
  },
  act(w, action) {
    w.hosts.table.send(action);
  },
  reply({ state }, { action: { op } }, result) {
    if (op === "abort") return expect(result, "rollback").toEqual("aborted");
    if (op === "stale") return expect(result, "stale-selection").toEqual("conflict");
    expect(result, "commit").toEqual("saved");
    for (const [i, row] of state.rows.entries()) {
      row.version++;
      if (op !== "noop") {
        row.score += i + 1;
        row.selection++;
      }
    }
    if (op === "append") state.rows.push({ score: 0, version: 1, selection: 1 });
  },
  check({ state, snapshots }) {
    expect(snapshots.table, "atomic-rows-and-selections").toEqual({
      count: state.rows.length,
      selections: state.rows.length,
      rows: state.rows,
    });
  },
});
