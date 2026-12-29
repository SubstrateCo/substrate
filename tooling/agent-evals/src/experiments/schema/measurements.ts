import { attempts } from "./ledger.ts";
import { getTableName, sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

const tokens = () => ({
  input_tokens: integer(),
  output_tokens: integer(),
  cached_input_tokens: integer(),
  cached_write_tokens: integer(),
  reasoning_tokens: integer(),
  total_tokens: integer(),
});
const turnKey = () => ({
  attempt_id: text().notNull(),
  turn_position: integer().notNull(),
});
const invocationKey = () => ({
  ...turnKey(),
  invocation_index: integer().notNull(),
});

// Drizzle does not expose SQLite STRICT tables. These checks retain strict
// storage types as well as the measurement bounds in generated migrations.
function integrity(table: Record<string, AnySQLiteColumn>, flags: string[] = []) {
  return Object.entries(table).flatMap(([name, column]) => {
    const type = column.getSQLType();
    const storage = sql.raw(type === "real" ? "('real', 'integer')" : `('${type}')`);
    const constraints = [
      check(
        `${getTableName(column.table)}_${name}_type`,
        sql`${column} IS NULL OR typeof(${column}) IN ${storage}`,
      ),
    ];
    if (type !== "text")
      constraints.push(
        check(
          `${getTableName(column.table)}_${name}_bounds`,
          flags.includes(name) ? sql`${column} IN (0, 1)` : sql`${column} >= 0`,
        ),
      );
    return constraints;
  });
}

export const measurementResults = sqliteTable(
  "measurement_results",
  {
    attempt_id: text()
      .primaryKey()
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    success: integer().notNull(),
    calls: integer(),
    errors: integer(),
    rejected: integer(),
    native_calls: integer(),
    permission_prompts: integer(),
    questions: integer(),
    efficiency: real(),
    input_tokens: integer(),
    output_tokens: integer(),
    seconds: real(),
    self_writes: integer(),
    overall: real(),
    turns: integer(),
    minutes: real(),
    run_index: integer(),
    error: text(),
    record_error: text(),
    fixture_anchor: text(),
    record_model: text(),
    record_model_id: text(),
    record_harness: text(),
  },
  (table) => integrity(table, ["success"]),
);

export const measurementChecks = sqliteTable(
  "measurement_checks",
  {
    attempt_id: text()
      .notNull()
      .references(() => measurementResults.attempt_id, { onDelete: "cascade" }),
    position: integer().notNull(),
    name: text().notNull(),
    pass: integer().notNull(),
    applicable: integer(),
    dimension: text(),
    detail: text(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.position] }),
    ...integrity(table, ["pass", "applicable"]),
  ],
);

export const measurementDimensions = sqliteTable(
  "measurement_dimensions",
  {
    attempt_id: text()
      .notNull()
      .references(() => measurementResults.attempt_id, { onDelete: "cascade" }),
    name: text().notNull(),
    score: real(),
  },
  (table) => [primaryKey({ columns: [table.attempt_id, table.name] }), ...integrity(table)],
);

export const measurementTurns = sqliteTable(
  "measurement_turns",
  {
    attempt_id: text()
      .notNull()
      .references(() => measurementResults.attempt_id, { onDelete: "cascade" }),
    position: integer().notNull(),
    ms: real(),
    has_attempt_usages: integer().notNull(),
    has_native_items: integer().notNull(),
    has_native_updates: integer().notNull(),
    started_at_ms: real(),
    turn_id: text(),
    session_id: text(),
    session: text(),
    step: text(),
    step_index: integer(),
    day: integer(),
    epoch: integer(),
    attempt: integer(),
    model: text(),
    model_id: text(),
    harness: text(),
    status: text(),
    error: text(),
    has_timeline: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.position] }),
    ...integrity(table, [
      "has_attempt_usages",
      "has_native_items",
      "has_native_updates",
      "has_timeline",
    ]),
  ],
);

function turnReference(table: { attempt_id: AnySQLiteColumn; turn_position: AnySQLiteColumn }) {
  return foreignKey({
    columns: [table.attempt_id, table.turn_position],
    foreignColumns: [measurementTurns.attempt_id, measurementTurns.position],
  }).onDelete("cascade");
}

export const measurementInvocations = sqliteTable(
  "measurement_invocations",
  {
    ...invocationKey(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.turn_position, table.invocation_index] }),
    turnReference(table),
    ...integrity(table),
  ],
);

function invocationReference(table: {
  attempt_id: AnySQLiteColumn;
  turn_position: AnySQLiteColumn;
  invocation_index: AnySQLiteColumn;
}) {
  return foreignKey({
    columns: [table.attempt_id, table.turn_position, table.invocation_index],
    foreignColumns: [
      measurementInvocations.attempt_id,
      measurementInvocations.turn_position,
      measurementInvocations.invocation_index,
    ],
  });
}

export const measurementUsages = sqliteTable(
  "measurement_usages",
  {
    ...invocationKey(),
    ...tokens(),
    context_used: integer(),
    context_window: integer(),
    model: text(),
    model_id: text(),
    harness: text(),
    has_model_usage: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.turn_position, table.invocation_index] }),
    invocationReference(table).onDelete("cascade"),
    ...integrity(table, ["has_model_usage"]),
  ],
);

export const measurementModelUsages = sqliteTable(
  "measurement_model_usages",
  {
    ...invocationKey(),
    position: integer().notNull(),
    model: text().notNull(),
    ...tokens(),
  },
  (table) => [
    primaryKey({
      columns: [table.attempt_id, table.turn_position, table.invocation_index, table.position],
    }),
    foreignKey({
      columns: [table.attempt_id, table.turn_position, table.invocation_index],
      foreignColumns: [
        measurementUsages.attempt_id,
        measurementUsages.turn_position,
        measurementUsages.invocation_index,
      ],
    }).onDelete("cascade"),
    ...integrity(table),
  ],
);

export const measurementToolCalls = sqliteTable(
  "measurement_tool_calls",
  {
    ...turnKey(),
    position: integer().notNull(),
    tool: text().notNull(),
    ok: integer().notNull(),
    code: text(),
    message: text(),
    approved: integer(),
    bytes: integer(),
    ms: real(),
    started_at_ms: real(),
    invocation_index: integer(),
    turn_id: text(),
    session_id: text(),
    proposal_id: text(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.turn_position, table.position] }),
    turnReference(table),
    invocationReference(table),
    ...integrity(table, ["ok", "approved"]),
  ],
);

export const measurementEvents = sqliteTable(
  "measurement_events",
  {
    ...invocationKey(),
    position: integer().notNull(),
    kind: text().notNull(),
    at_ms: real().notNull(),
    item_id: text(),
    request_id: text(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.turn_position, table.position] }),
    turnReference(table),
    invocationReference(table),
    ...integrity(table),
  ],
);

export const measurementSkills = sqliteTable(
  "measurement_skills",
  {
    ...turnKey(),
    position: integer().notNull(),
    item_id: text().notNull(),
    skill: text().notNull(),
    status: text(),
    started_at_ms: real(),
    invocation_index: integer(),
  },
  (table) => [
    primaryKey({ columns: [table.attempt_id, table.turn_position, table.position] }),
    unique().on(table.attempt_id, table.turn_position, table.item_id),
    turnReference(table),
    invocationReference(table),
    check("measurement_skills_item_id_nonempty", sql`length(${table.item_id}) > 0`),
    check("measurement_skills_skill_nonempty", sql`length(${table.skill}) > 0`),
    ...integrity(table),
  ],
);
