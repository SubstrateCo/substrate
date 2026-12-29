import "@/components/test-support";
import { useState } from "react";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const { useMessageTouch } = await import("./use-message-touch");
const { Button } = await import("@/components/ui/button");

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

function setup() {
  const actions = mock();
  function Message() {
    const gesture = useMessageTouch({ onLongPress: actions });
    return (
      <article {...gesture.handlers} data-testid="message">
        <p>Message text</p>
        <a href="#attachment">Attachment</a>
      </article>
    );
  }
  const view = render(<Message />);
  const row = view.getByTestId("message");
  return { ...view, row, actions };
}

function pointer(target: Element, type: string, x: number, y = 100, extra = {}) {
  fireEvent(
    target,
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType: "touch",
      isPrimary: true,
      pointerId: 1,
      clientX: x,
      clientY: y,
      ...extra,
    }),
  );
}

test.each(["pointercancel", "lostpointercapture"])("%s cancels a hold", (event) => {
  const { row, actions } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, event, 80);
  expect(fireEvent.contextMenu(row)).toBe(true);
  expect(actions).not.toHaveBeenCalled();
});

test.each([
  [170, 100],
  [80, 140],
])("dragging to %i, %i cancels a hold", async (x, y) => {
  const { row, actions } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", x, y);
  await act(() => new Promise((resolve) => setTimeout(resolve, 480)));
  expect(fireEvent.contextMenu(row)).toBe(true);
  expect(actions).not.toHaveBeenCalled();
});

test("scrolling and stopping momentum suppress long presses", () => {
  const { row, actions } = setup();
  pointer(row, "pointerdown", 80);
  fireEvent.scroll(document);
  expect(fireEvent.contextMenu(row)).toBe(true);
  pointer(row, "pointerdown", 80);
  expect(fireEvent.contextMenu(row)).toBe(true);
  expect(actions).not.toHaveBeenCalled();
});

test("links, browser edges, mouse input, and multiple fingers do not open actions", () => {
  const { row, getByRole, actions } = setup();
  const hold = (target: Element, x = 80, extra = {}) => {
    pointer(target, "pointerdown", x, 100, extra);
    expect(fireEvent.contextMenu(target)).toBe(true);
  };
  hold(getByRole("link"));
  hold(row, 5);
  hold(row, 80, { pointerType: "mouse" });
  pointer(row, "pointerdown", 80);
  hold(row, 120, { pointerId: 2, isPrimary: false });
  expect(actions).not.toHaveBeenCalled();
});

test("text selection cancels a hold and keeps the native context menu", () => {
  const { row, actions } = setup();
  pointer(row, "pointerdown", 80);
  const range = document.createRange();
  range.selectNodeContents(row.querySelector("p")!);
  act(() => {
    window.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  expect(fireEvent.contextMenu(row)).toBe(true);
  expect(actions).not.toHaveBeenCalled();
});

test("a hold opens actions once", async () => {
  const { row, actions } = setup();
  pointer(row, "pointerdown", 80);
  await act(() => new Promise((resolve) => setTimeout(resolve, 480)));
  expect(actions).toHaveBeenCalledTimes(1);
  pointer(row, "pointermove", 170);
  expect(fireEvent.contextMenu(row)).toBe(false);
  pointer(row, "pointerup", 170);
  expect(actions).toHaveBeenCalledTimes(1);
});

test("releasing a hold cannot click the new sheet even after gesture actions are disabled", () => {
  function Message() {
    const [open, setOpen] = useState(false);
    const { handlers } = useMessageTouch({
      onLongPress: open ? undefined : () => setOpen(true),
    });
    return (
      <>
        <article {...handlers}>Message body</article>
        {open && <Button onClick={() => setOpen(false)}>Sheet overlay</Button>}
      </>
    );
  }
  const view = render(<Message />);
  const body = view.getByRole("article");
  pointer(body, "pointerdown", 80);
  fireEvent.contextMenu(body);
  const overlay = view.getByRole("button", { name: "Sheet overlay" });
  pointer(overlay, "pointerup", 80);
  expect(fireEvent.click(overlay, { detail: 1 })).toBe(false);
  expect(view.getByRole("button", { name: "Sheet overlay" })).toBe(overlay);
  pointer(overlay, "pointerdown", 80);
  pointer(overlay, "pointerup", 80);
  fireEvent.click(overlay, { detail: 1 });
  expect(view.queryByRole("button", { name: "Sheet overlay" })).toBeNull();
});

test("idle message rows share scroll tracking and do no render work on scroll", () => {
  let renders = 0;
  const onLongPress = () => {};
  function Row() {
    renders++;
    const { handlers } = useMessageTouch({ onLongPress });
    return <article {...handlers}>Message</article>;
  }
  const addListener = spyOn(document, "addEventListener");
  const rows = (count: number) => Array.from({ length: count }, (_, index) => <Row key={index} />);
  const countListeners = (event: string) =>
    addListener.mock.calls.filter(([name]) => name === event).length;
  try {
    const view = render(rows(1));
    expect(countListeners("scroll")).toBe(1);
    const selectionListeners = countListeners("selectionchange");
    view.rerender(rows(20));
    expect(countListeners("scroll")).toBe(1);
    expect(countListeners("selectionchange")).toBe(selectionListeners);
    const beforeScroll = renders;
    fireEvent.scroll(document);
    expect(renders).toBe(beforeScroll);
  } finally {
    addListener.mockRestore();
  }
});
