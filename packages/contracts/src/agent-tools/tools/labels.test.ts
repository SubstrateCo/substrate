import { labelTools } from "./labels.ts";
import { fieldValues } from "./shared.ts";
import { taskTools } from "./tasks.ts";
import { expect, test } from "bun:test";

test("shared label changes check both records and all label references", () => {
  const tool = labelTools.update_record_labels;
  const recordIds = [crypto.randomUUID(), crypto.randomUUID()];
  const add = [crypto.randomUUID(), crypto.randomUUID()];
  const remove = [crypto.randomUUID()];
  const input = { requestId: crypto.randomUUID(), recordIds, changes: { add, remove } };
  const parsed = tool.input.parse(input);
  const targets = (access: string) =>
    new Set(
      tool.targets.filter((t) => t.access === access).flatMap((t) => fieldValues(parsed, t.field)),
    );
  expect(targets("edit")).toEqual(new Set(recordIds));
  expect(targets("view")).toEqual(new Set([...add, ...remove]));
  for (const changes of [{}, { add, remove: add }, { add: [] }])
    expect(tool.input.safeParse({ ...input, changes }).success).toBe(false);
});

test("task writes check selected labels and recheck labels returned on untouched fields", () => {
  const labelIds = [crypto.randomUUID()];
  const output = { records: [{ detail: { labels: [{ id: labelIds[0]! }] } }] };
  const input = { records: [{ labelIds }], updates: [{ changes: { labelIds } }] };
  for (const tool of [taskTools.create_tasks, taskTools.update_tasks]) {
    expect(tool.targets.flatMap(({ field }) => fieldValues(input, field))).toEqual(labelIds);
    expect(tool.shows.flatMap(({ field }) => fieldValues(output, field))).toEqual(labelIds);
  }
});
