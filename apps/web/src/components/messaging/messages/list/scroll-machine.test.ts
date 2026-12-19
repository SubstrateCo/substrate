import { measuredMode, scrollAction, type ScrollSnapshot } from "./scroll-machine";
import { expect, test } from "bun:test";

const reading: ScrollSnapshot = {
  mode: "reading",
  top: 400,
  bottom: 800,
  height: 500,
  width: 600,
  olderPage: false,
  lastId: "a",
};

test("only live arrivals flag unseen messages, until the reader returns", () => {
  expect(measuredMode({ ...reading, mode: "opening" }, 400, false, "a")).toBe("reading");
  expect(measuredMode({ ...reading, olderPage: true }, 400, false, "b")).toBe("reading");
  expect(measuredMode(reading, 400, false, "a")).toBe("reading");
  const mode = measuredMode(reading, 420, false, "b");
  expect(mode).toBe("unseen");
  const unseen = { ...reading, mode, lastId: "b" };
  expect(measuredMode(unseen, 100, false, "b")).toBe("unseen");
  expect(measuredMode(unseen, 0, true, "b")).toBe("reading");
  expect(measuredMode(unseen, 0, false, "b")).toBe("following");
});

test("a resize that clamps the scroll offset still restores the reader's anchor", () => {
  const node = { scrollTop: 350, scrollHeight: 850, clientHeight: 500, clientWidth: 600 };
  expect(scrollAction(reading, node, "scroll")).toBe("anchor");
  expect(scrollAction(reading, node, "layout")).toBe("anchor");
});

test("a thread pane changing width preserves the anchor despite a shifted offset", () => {
  const node = { scrollTop: 720, scrollHeight: 1600, clientHeight: 500, clientWidth: 420 };
  expect(scrollAction(reading, node, "layout")).toBe("anchor");
});

test("a queued scroll at the old bottom follows growth only on the live page", () => {
  const node = { scrollTop: 800, scrollHeight: 1600, clientHeight: 500, clientWidth: 600 };
  for (const event of ["scroll", "layout"] as const) {
    expect(scrollAction(reading, node, event)).toBe("latest");
    expect(scrollAction({ ...reading, olderPage: true }, node, event)).toBe("measure");
  }
});
