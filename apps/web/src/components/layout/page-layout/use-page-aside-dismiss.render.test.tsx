import "@/components/test-support";
import { cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { usePageAsideDismiss } = await import("./use-page-aside-dismiss");
afterEach(cleanup);

test("a closed mounted question releases Escape and reopening owns it again", () => {
  let closes = 0;
  renderHook(() => usePageAsideDismiss(() => closes++, true, "Thread"));
  const question = (state: "open" | "closed") => (
    <div role="dialog" data-slot="popover-content" data-state={state}>
      Draft answer
    </div>
  );
  const overlay = render(question("open"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(closes).toBe(0);
  overlay.rerender(question("closed"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(closes).toBe(1);
  overlay.rerender(question("open"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(closes).toBe(1);
});

test("hidden dialog descendants do not block a replacement aside's Escape listener", () => {
  let retired = 0;
  const previous = renderHook(() => usePageAsideDismiss(() => retired++, true, "Old thread"));
  previous.unmount();
  let closes = 0;
  renderHook(() => usePageAsideDismiss(() => closes++, true, "New thread"));
  render(
    <div hidden>
      <div role="dialog">Saved draft</div>
    </div>,
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(closes).toBe(1);
  expect(retired).toBe(0);
});
