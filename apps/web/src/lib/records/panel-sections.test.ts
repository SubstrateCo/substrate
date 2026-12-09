import { sectionState, withSectionState, withoutPanelChoices } from "./panel-sections";
import { describe, expect, it } from "bun:test";

describe("panel section state", () => {
  it("folds activity and opens every other section until the person chooses", () => {
    expect(sectionState({}, "task", "activity")).toBe("collapsed");
    expect(sectionState({}, "task", "discussion")).toBe("open");
  });

  it("applies a saved choice only to its own panel type", () => {
    const saved = withSectionState({}, "task", "activity", "open");
    expect(sectionState(saved, "task", "activity")).toBe("open");
    expect(sectionState(saved, "deal", "activity")).toBe("collapsed");
  });

  it("drops a choice that matches the default, so a later default change still applies", () => {
    const opened = withSectionState({}, "deal", "activity", "open");
    const hidden = withSectionState(opened, "deal", "links", "hidden");
    expect(withSectionState(hidden, "deal", "activity", "collapsed")).toEqual({
      deal: { links: "hidden" },
    });
    expect(withSectionState({ deal: { links: "hidden" } }, "deal", "links", "open")).toEqual({});
  });

  it("resets one panel type and keeps the others", () => {
    const saved = { task: { links: "hidden" as const }, deal: { activity: "open" as const } };
    expect(withoutPanelChoices(saved, "task")).toEqual({ deal: { activity: "open" } });
  });
});
