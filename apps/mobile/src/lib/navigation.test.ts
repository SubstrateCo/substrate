import { firstParam, isScreenRecord, recordTargetFor } from "./navigation";
import { describe, expect, test } from "bun:test";

describe("record targets", () => {
  test("a task keeps its project, so its screen opens in the right project", () => {
    expect(recordTargetFor("task", "task-1", "project-1")).toEqual({
      kind: "task",
      id: "task-1",
      projectId: "project-1",
    });
  });

  test("records without a mobile screen still open their app instead of being dropped", () => {
    for (const type of ["table", "calendar_event", "interface", "file", "file_folder"] as const) {
      const target = recordTargetFor(type, "record-1");
      expect(target.id).toBe("record-1");
      expect(isScreenRecord(target)).toBe(false);
    }
    expect(recordTargetFor("table_row", "row-1", "table-1")).toEqual({
      kind: "table_row",
      id: "row-1",
      location: "table-1",
    });
  });

  test("an interaction opens the interaction screen", () => {
    const target = recordTargetFor("contact_interaction", "interaction-1");
    expect(target).toEqual({ kind: "interaction", id: "interaction-1" });
    expect(isScreenRecord(target)).toBe(true);
  });

  test("reads the first deep-link parameter without joining values", () => {
    expect(firstParam(["contact-1", "contact-2"])).toBe("contact-1");
    expect(firstParam(undefined)).toBeUndefined();
  });
});
