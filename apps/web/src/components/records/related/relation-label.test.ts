import { relationCaption, relationLabel } from "./relation-label";
import { describe, expect, test } from "bun:test";

describe("record relation labels", () => {
  test("keeps provenance direction distinct from symmetric context", () => {
    expect(relationLabel("created_from", "incoming")).toBe("Created from this record");
    expect(relationLabel("created_from", "outgoing")).toBe("Created from");
    expect(relationLabel("related_to", "incoming")).toBe("Related record");
    expect(relationLabel("related_to", "outgoing")).toBe("Related record");
  });

  test("names structural relations without presenting them as context links", () => {
    expect(relationLabel("parent_task", "none")).toBe("Parent task");
    expect(relationLabel("company", "none")).toBe("Company");
  });

  test("a section of one kind drops captions that only name the kind or a plain link", () => {
    expect(relationCaption({ relation: "company" }, "Company", true)).toBeUndefined();
    expect(relationCaption({ relation: "related_to" }, "Task", true)).toBeUndefined();
    expect(relationCaption({ relation: "company" }, "Company", false)).toBe("Company");
    expect(relationCaption({ relation: "related_to" }, "Task", false)).toBe("Related record");
  });

  test("a real relation keeps its caption in a section of one kind", () => {
    expect(relationCaption({ relation: "Blocks" }, "Task", true)).toBe("Blocks");
    expect(relationCaption({ relation: "subtask" }, "Task", true)).toBe("Subtask");
    expect(relationCaption({ relation: "created_from", direction: "incoming" }, "Task", true)).toBe(
      "Created from this record",
    );
  });

  test("field labels stay distinct even when they name the record kind", () => {
    expect(
      relationCaption(
        { relation: "reference", direction: "outgoing", label: "Company" },
        "Company",
        true,
      ),
    ).toBe("Company");
    expect(
      relationCaption(
        { relation: "referenced_by_row", direction: "incoming", label: "Customers" },
        "Row",
        true,
      ),
    ).toBe("Customers");
    expect(relationCaption({ relation: "referenced_by_row" }, "Row", true)).toBe(
      "Referenced by row",
    );
  });
});
