import { createScreenCaptureSelection } from "./screen-capture-selection.ts";
import { describe, expect, test } from "bun:test";

function fixture() {
  const selection = createScreenCaptureSelection<object, { id: string }>();
  const frame = {};
  const result: ({ id: string } | undefined)[] = [];
  const sources = [{ id: "screen:1" }, { id: "window:2" }];
  let current = true;
  const id = selection.begin(
    frame,
    sources,
    () => current,
    (source) => result.push(source),
  )!;
  return { selection, frame, result, sources, id, invalidate: () => (current = false) };
}

describe("screen source selection", () => {
  test("waits for explicit source selection and grants only the chosen source once", () => {
    const f = fixture();
    expect(f.result).toEqual([]);
    expect(f.selection.select(f.frame, f.id, "window:2")).toBe(true);
    expect(f.result).toEqual([f.sources[1]]);
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(false);
    expect(f.result).toHaveLength(1);
  });

  test("does not accept another frame or another request's choice", () => {
    const f = fixture();
    expect(f.selection.select({}, f.id, "screen:1")).toBe(false);
    expect(f.selection.select(f.frame, "old-request", "screen:1")).toBe(false);
    expect(f.result).toEqual([]);
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(true);
    expect(f.result).toEqual([f.sources[0]]);
  });

  test("invalid and cancelled selections never fall back to the first source", () => {
    for (const source of ["screen:unlisted", null]) {
      const f = fixture();
      f.selection.select(f.frame, f.id, source);
      expect(f.result).toEqual([undefined]);
    }
  });

  test("invalidated documents cannot grant a source", () => {
    const f = fixture();
    f.invalidate();
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(false);
    expect(f.result).toEqual([undefined]);
  });

  test("lifecycle cancellation settles once and concurrent requests do not replace the picker", () => {
    const f = fixture();
    expect(
      f.selection.begin(
        {},
        [],
        () => true,
        () => {},
      ),
    ).toBeUndefined();
    f.selection.cancel();
    f.selection.cancel();
    expect(f.result).toEqual([undefined]);
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(false);
  });
});
