import { relationLabel } from "./relation-label.ts";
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
});
