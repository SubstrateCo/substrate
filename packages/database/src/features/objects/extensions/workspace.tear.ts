import { columnDefinition } from "@substrate/contracts/objects/fields";

import { fieldColumnName, workspaceSchemaName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { freshDatabase } from "../../../testing/database/database";
import { queryTaskSummaries } from "../../tasks/queries/queries";
import { provisionExtensionFields, readExtensionSchema } from "./catalog";
import { patchObjectExtensions, readObjectExtensions } from "./repository";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { sql } from "drizzle-orm";

const sides = ["a", "b"] as const;
type Side = (typeof sides)[number];
type Field = { id: string; name: string; type: "text" | "number" | "checkbox" };
type Value = string | number | boolean;
type Workspace = {
  fields: Field[];
  revision: number;
  version: number;
  values: Record<string, Value>;
};
type Action = { side: Side; revision: number } & (
  | { op: "add" | "rename" | "abort" | "retry" | "stale" | "member"; fields: Field[] }
  | {
      op: "write" | "clear" | "foreign" | "staleWrite" | "staleSchema";
      version: number;
      id: string;
      value: Value;
    }
);

// Reuse field IDs across organizations so a missing workspace qualifier is observable.
const fields: Field[] = [
  { id: "00000000-0000-4000-8000-000000000001", type: "number", name: "Score" },
  { id: "00000000-0000-4000-8000-000000000002", type: "text", name: "Notes" },
  { id: "00000000-0000-4000-8000-000000000003", type: "checkbox", name: "Ready" },
];

async function open() {
  const f = await freshDatabase();
  async function workspace(organizationId: string, actorEntityId: string, userId: string) {
    const ctx = new RepositoryContext(f.db, { organizationId, actorEntityId, userId });
    const repos = f.forActor(actorEntityId, organizationId);
    const { entityId: projectEntityId } = await repos.projects.create({ name: "Fields" });
    const { entityId } = await repos.tasks.create({ projectEntityId, title: "Review" });
    return { ctx, entityId, projectEntityId };
  }
  return {
    a: await workspace(f.orgA, f.alice, "alice"),
    b: await workspace(f.orgB, f.outsider, "outsider"),
    member: new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.bob,
      userId: "bob",
    }),
  };
}
type App = Awaited<ReturnType<typeof open>>;

// Observe every physical field, including columns missing from the logical schema after rollback.
async function storage(ctx: RepositoryContext, entityId: string) {
  const namespace = workspaceSchemaName(ctx.scope);
  const columns = await ctx.db.execute<{ name: string; type: string }>(sql`
    SELECT column_name AS name, data_type AS type
    FROM information_schema.columns
    WHERE table_schema = ${namespace} AND table_name = 'tasks'
      AND left(column_name, 2) = 'f_'
    ORDER BY column_name
  `);
  if (!columns.length) return { columns: [], cells: {} };
  const [cells] = await ctx.db.execute(sql`
    SELECT ${sql.join(
      columns.map(({ name }) => sql.identifier(name)),
      sql`, `,
    )}
    FROM ${sql.identifier(namespace)}.tasks WHERE entity_id = ${entityId}
  `);
  return { columns: [...columns], cells };
}

async function observe({ ctx, entityId, projectEntityId }: App[Side]) {
  const schema = await readExtensionSchema(ctx, "task");
  const record = await readObjectExtensions(ctx, { objectKey: "task", entityId });
  const summaries = await queryTaskSummaries(ctx, { projectEntityId });
  return {
    storage: await storage(ctx, entityId),
    revision: schema.revision,
    fields: schema.fields.map(({ definition: { id, name, type } }) => ({ id, name, type })),
    record: { schemaVersion: record.schemaVersion, version: record.version, values: record.values },
    tasks: summaries.map(({ task }) => task.extensions),
  };
}

type Snapshot = Record<Side, Awaited<ReturnType<typeof observe>>>;
const workspace = host<App, Action, string, Snapshot>({
  open,
  async observe(app) {
    return { a: await observe(app.a), b: await observe(app.b) };
  },
  async act(app, action) {
    const { side, op, revision } = action;
    const { ctx, entityId } = app[side];
    const abort = new Error("Abort after provisioning");
    try {
      if ("fields" in action) {
        const provision = (tx: RepositoryContext) =>
          provisionExtensionFields(tx, {
            objectKey: "task",
            owner: "workspace",
            fields: action.fields.map((field) => columnDefinition.parse(field)),
            expectedSchemaVersion: revision,
          });
        if (op === "abort") {
          await ctx.transaction(async (tx) => {
            await provision(tx);
            throw abort;
          });
        } else await provision(op === "member" ? app.member : ctx);
      } else {
        await patchObjectExtensions(ctx, {
          objectKey: "task",
          entityId: op === "foreign" ? app[side === "a" ? "b" : "a"].entityId : entityId,
          expectedSchemaVersion: revision,
          expectedVersion: action.version,
          ...(op === "clear" ? { clear: [action.id] } : { set: { [action.id]: action.value } }),
        });
      }
      return "ok";
    } catch (error) {
      if (error === abort) return "aborted";
      if (error instanceof AccessDeniedError) return "denied";
      if (error instanceof ConflictError) return "conflict";
      throw error;
    }
  },
});

function choices(side: Side, state: Workspace) {
  const { revision, version } = state;
  const options: Choice<Action>[] = [];
  const next = fields[state.fields.length];
  if (next) {
    const proposal = { side, revision, fields: [...state.fields, next] };
    options.push(
      choice<Action>({ ...proposal, op: "add" }),
      choice<Action>({ ...proposal, op: "abort" }),
    );
    if (side === "a") options.push(choice<Action>({ ...proposal, op: "member" }));
  }
  for (const { id, type } of state.fields) {
    const renamed = state.fields.map((field) =>
      field.id === id ? { ...field, name: `Label "${revision}"` } : field,
    );
    options.push(choice<Action>({ side, op: "rename", revision, fields: renamed }));
    const values = { number: [0, 17], checkbox: [false, true], text: ["O'Brien", side] };
    for (const value of values[type])
      options.push(choice<Action>({ side, op: "write", revision, version, id, value }));
    const patch = { side, revision, version, id, value: values[type][0]! };
    if (id in state.values) options.push(choice<Action>({ ...patch, op: "clear" }));
    if (id === state.fields[0]!.id) {
      options.push(choice<Action>({ ...patch, op: "foreign" }));
      options.push(choice<Action>({ ...patch, op: "staleSchema", revision: revision - 1 }));
      options.push(choice<Action>({ side, op: "stale", revision: revision - 1, fields: renamed }));
      if (version)
        options.push(choice<Action>({ ...patch, op: "staleWrite", version: version - 1 }));
    }
  }
  return options;
}

const empty = (): Workspace => ({ fields: [], revision: 0, version: 0, values: {} });
type State = Record<Side, Workspace> & { retry?: Action };
export default test<Action, State, { workspace: typeof workspace }>({
  id: "workspace-task-extensions",
  hosts: { workspace },
  maxSteps: 18,
  state: () => ({ a: empty(), b: empty() }),
  choices({ state }) {
    if (state.retry) return [choice<Action>(state.retry)];
    return sides.flatMap((side) => choices(side, state[side]));
  },
  act(w, action) {
    w.hosts.workspace.send(action);
  },
  reply({ state }, { action }, result) {
    const { side, op } = action;
    const current = state[side];
    if (op === "member" || op === "foreign") {
      expect(result, "scope-denied").toEqual("denied");
    } else if (op === "stale" || op === "staleWrite" || op === "staleSchema") {
      expect(result, "revision-conflict").toEqual("conflict");
    } else if (action.op === "abort") {
      expect(result, "caller-rollback").toEqual("aborted");
      state.retry = { ...action, op: "retry" };
    } else {
      expect(result, "accepted").toEqual("ok");
      if ("fields" in action) {
        delete state.retry;
        current.fields = action.fields;
        current.revision++;
      } else {
        const { id, value } = action;
        if (op === "clear") {
          delete current.values[id];
          current.version++;
        } else if (current.values[id] !== value) {
          current.values[id] = value;
          current.version++;
        }
      }
    }
  },
  check({ state, snapshots }) {
    for (const side of sides) {
      const { fields, revision, version, values } = state[side];
      const record = { schemaVersion: revision, version, values };
      const types = { number: "double precision", text: "text", checkbox: "boolean" };
      const columns = fields.map(({ id, type }) => ({
        name: fieldColumnName(id),
        type: types[type],
      }));
      const cells = Object.fromEntries(
        fields.map(({ id }) => [fieldColumnName(id), values[id] ?? null]),
      );
      expect(snapshots.workspace[side], `workspace-${side}`).toEqual({
        fields: [...fields],
        revision,
        record,
        tasks: [record],
        storage: { columns, cells },
      });
    }
  },
});
