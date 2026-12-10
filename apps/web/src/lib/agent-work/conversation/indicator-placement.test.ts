import { indicatorPlacement, indicatorThread } from "./indicator-placement";
import { expect, test } from "bun:test";

test("thread-root work has one owning pane, independent of loaded history", () => {
  expect(indicatorThread("root", "root")).toBeNull();
  expect(indicatorThread("root", "reply")).toBe("root");
  expect(indicatorThread("root", undefined)).toBe("root");
  expect(indicatorThread(null, "message")).toBeNull();
});

test("unloaded and missing anchors always have a composer fallback", () => {
  const messages = new Set(["latest"]);
  expect(indicatorPlacement("older", messages)).toBe("notice");
  expect(indicatorPlacement(null, messages)).toBe("notice");
});

test("an owner's unmounted or grouped inline status does not hide working", () => {
  const messages = new Set(["reply"]);
  expect(indicatorPlacement("reply", messages, false)).toBe("notice");
  expect(indicatorPlacement("reply", messages, true)).toBe("inline");
  // Presence has a dedicated row for every loaded anchor.
  expect(indicatorPlacement("reply", messages)).toBe("inline");
});
