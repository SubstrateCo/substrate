import { queryWrites, selectsFrom } from "./queries";
import { expect, test } from "bun:test";

test("SQL counters distinguish operation names in data from writes, including writable CTEs", () => {
  expect(
    queryWrites(`select 'row_updated', 'update "tasks"', "update" from "entity_activity"`),
  ).toEqual([]);
  expect(
    queryWrites(
      `with changed as (update "tasks" set title = $1 returning *) select * from changed`,
    ),
  ).toEqual(["update"]);
  expect(queryWrites(`insert into "tasks" values ($1)`)).toEqual(["insert"]);
  expect(queryWrites(`delete from "tasks" where id = $1`)).toEqual(["delete"]);
});

test("read counters recognize schema-qualified sources and ignore aliases", () => {
  expect(selectsFrom(`select * from "ws_abc"."tasks"`, "tasks")).toBe(true);
  expect(selectsFrom(`select * from "ws_abc"."tasks"`, "ws_abc")).toBe(false);
  expect(selectsFrom(`select * from "entities" "tasks"`, "tasks")).toBe(false);
});

test("candidate counters ignore nested subscription authority probes", () => {
  expect(
    selectsFrom(
      `select * from "agent_subscriptions" left join "agent_object_bindings" on true`,
      "agent_subscriptions",
    ),
  ).toBe(true);
  expect(
    selectsFrom(
      `select exists (select 1 from "agent_subscriptions") from jsonb_to_recordset($1)`,
      "agent_subscriptions",
    ),
  ).toBe(false);
  expect(
    selectsFrom(
      `select (select id from "other") from "agent_subscriptions"`,
      "agent_subscriptions",
    ),
  ).toBe(true);
});
