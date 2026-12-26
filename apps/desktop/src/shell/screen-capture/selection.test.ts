import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media-ipc";

import { createScreenCaptureSelection, stageCaptureSources } from "./selection.ts";
import { describe, expect, test } from "bun:test";
import type { Video } from "electron";

function fixture() {
  const selection = createScreenCaptureSelection<object, { id: string }>();
  const frame = {};
  const result: ({ id: string } | undefined)[] = [];
  const failures: (ScreenCaptureFailure | undefined)[] = [];
  const sources = [{ id: "screen:1" }, { id: "window:2" }];
  let current = true;
  const id = selection.begin(
    frame,
    sources,
    () => current,
    ({ source, failure }) => {
      result.push(source);
      failures.push(failure);
    },
  )!;
  return { selection, frame, result, failures, sources, id, invalidate: () => (current = false) };
}

describe("screen source selection", () => {
  test("the picker gets every preview but the pending grant retains zero native thumbnails", () => {
    const available: Video[] = [];
    const sources = Array.from({ length: 30 }, (_, index) => ({
      id: index ? `window:${index}` : "screen:0",
      name: `Source ${index}`,
      thumbnail: { toDataURL: () => `preview:${index}` },
    }));
    const previews = stageCaptureSources(available, sources);
    expect(previews.map((entry) => entry.thumbnail)).toEqual(
      sources.map((_, index) => `preview:${index}`),
    );
    expect(previews[0]?.kind).toBe("screen");
    expect(previews[29]?.kind).toBe("window");
    expect(available.filter((entry) => "thumbnail" in entry)).toHaveLength(0);
    expect(available).toEqual(sources.map(({ id, name }) => ({ id, name })));
  });

  test("waits for explicit source selection and grants only the chosen source once", () => {
    const f = fixture();
    expect(f.result).toEqual([]);
    expect(f.selection.select(f.frame, f.id, "window:2")).toBe(true);
    expect(f.result).toEqual([{ id: "window:2" }]);
    expect(f.failures).toEqual([undefined]);
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(false);
    expect(f.result).toHaveLength(1);
  });

  test("does not accept another frame or another request's choice", () => {
    const f = fixture();
    expect(f.selection.select({}, f.id, "screen:1")).toBe(false);
    expect(f.selection.select(f.frame, "old-request", "screen:1")).toBe(false);
    expect(f.result).toEqual([]);
    expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(true);
    expect(f.result).toEqual([{ id: "screen:1" }]);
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
    expect(f.failures).toEqual(["interrupted"]);
  });

  test("user cancellation stays distinct from an invalid source", () => {
    const cancelled = fixture();
    expect(cancelled.selection.select(cancelled.frame, cancelled.id, null)).toBe(true);
    expect(cancelled.failures).toEqual(["cancelled"]);
    const invalid = fixture();
    expect(invalid.selection.select(invalid.frame, invalid.id, "unlisted")).toBe(false);
    expect(invalid.failures).toEqual(["invalid-source"]);
  });

  test.each(["timed-out", "no-sources", "permission-denied", "unavailable"] as const)(
    "%s survives cancellation and cannot be replaced by a later choice",
    (failure) => {
      const f = fixture();
      f.selection.cancel(failure);
      expect(f.sources).toHaveLength(0);
      f.selection.cancel();
      expect(f.selection.select(f.frame, f.id, "screen:1")).toBe(false);
      expect(f.result).toEqual([undefined]);
      expect(f.failures).toEqual([failure]);
    },
  );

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
