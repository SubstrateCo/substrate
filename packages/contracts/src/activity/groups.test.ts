import { tableActivityActions } from "../tables/activity.ts";
import {
  activityActionField,
  activityActions,
  activityEventGroup,
  eventChangedFields,
} from "./activity.ts";
import { expect, test } from "bun:test";

test("every activity action has an event group entry, and no other key does", () => {
  const missing = activityActions.filter((action) => !Object.hasOwn(activityEventGroup, action));
  expect(missing).toEqual([]);
  expect(Object.keys(activityEventGroup).sort()).toEqual([...new Set(activityActions)].sort());
});

test("access changes are never subscribable", () => {
  expect(activityEventGroup.shared).toBeNull();
  expect(activityEventGroup.unshared).toBeNull();
});

test("a changed-field filter can name the field of every content action that changes one field", () => {
  // `updated` stores its changed fields; a table row action changes a row, not a field.
  const storesOrHasNone = new Set<string>(["updated", ...tableActivityActions]);
  const unnamed = activityActions.filter(
    (action) =>
      activityEventGroup[action] === "content" &&
      !storesOrHasNone.has(action) &&
      !activityActionField[action],
  );
  expect(unnamed).toEqual([]);
});

test("an event's changed fields include the field its action names", () => {
  expect(eventChangedFields("title_changed", [])).toEqual(["title"]);
  expect(eventChangedFields("due_date_changed", [])).toEqual(["dueDate"]);
  expect(eventChangedFields("updated", ["summary"])).toEqual(["summary"]);
});
