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
  const reply = mock();
  const actions = mock();
  function Message() {
    const gesture = useMessageTouch({ onReply: reply, onLongPress: actions });
    return (
      <article
        {...gesture.handlers}
        data-testid="message"
        data-distance={gesture.distance}
        data-ready={gesture.ready}
      >
        <p>Message text</p>
        <a href="#attachment">Attachment</a>
      </article>
    );
  }
  const view = render(<Message />);
  const row = view.getByTestId("message");
  return { ...view, row, reply, actions };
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

test("swipe follows the finger, arms reply, and fires once on release", () => {
  const { row, reply, actions } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 116);
  expect(Number(row.dataset.distance)).toBe(36);
  expect(row.dataset.ready).toBe("false");
  expect(reply).not.toHaveBeenCalled();
  pointer(row, "pointermove", 160);
  expect(row.dataset.ready).toBe("true");
  expect(Number(row.dataset.distance)).toBeLessThan(80);
  pointer(row, "pointerup", 160);
  pointer(row, "pointerup", 160);
  expect(reply).toHaveBeenCalledTimes(1);
  expect(row.dataset.distance).toBe("0");
  expect(actions).not.toHaveBeenCalled();
});

test("moving back below the threshold disarms reply", () => {
  const { row, reply } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  pointer(row, "pointermove", 110);
  expect(row.dataset.ready).toBe("false");
  pointer(row, "pointerup", 110);
  expect(reply).not.toHaveBeenCalled();
});

test("a swipe starting inside message text keeps the child's implicit capture", () => {
  const { row, reply } = setup();
  const body = row.querySelector("p")!;
  // Reproduce the browser event emitted if the row steals capture from the text child.
  Object.defineProperty(row, "setPointerCapture", {
    value: () => pointer(body, "lostpointercapture", 160),
  });
  pointer(body, "pointerdown", 80);
  pointer(body, "pointermove", 160);
  expect(row.dataset.ready).toBe("true");
  pointer(body, "pointerup", 160);
  expect(reply).toHaveBeenCalledTimes(1);
  expect(row.dataset.distance).toBe("0");
});

test.each(["pointercancel", "lostpointercapture"])("%s cancels an armed reply", (event) => {
  const { row, reply } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  pointer(row, event, 170);
  expect(row.dataset.distance).toBe("0");
  pointer(row, "pointerup", 170);
  expect(reply).not.toHaveBeenCalled();
});

test("vertical scrolling never turns into a swipe or hold", async () => {
  const { row, reply, actions } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 85, 140);
  pointer(row, "pointermove", 180, 145);
  expect(row.dataset.distance).toBe("0");
  await act(() => new Promise((resolve) => setTimeout(resolve, 480)));
  pointer(row, "pointerup", 180, 145);
  expect(reply).not.toHaveBeenCalled();
  expect(actions).not.toHaveBeenCalled();
});

test("scrolling cancels an armed swipe and a touch that stops momentum does not reply", () => {
  const { row, reply } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  fireEvent.scroll(document);
  expect(row.dataset.distance).toBe("0");
  pointer(row, "pointerup", 170);
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  pointer(row, "pointerup", 170);
  expect(reply).not.toHaveBeenCalled();
});

test("links, browser edges, mouse input, and multiple fingers do not reply", () => {
  const { row, getByRole, reply } = setup();
  const swipe = (target: Element, x = 80, extra = {}) => {
    pointer(target, "pointerdown", x, 100, extra);
    pointer(target, "pointermove", x + 100, 100, extra);
    pointer(target, "pointerup", x + 100, 100, extra);
  };
  swipe(getByRole("link"));
  swipe(row, 5);
  swipe(row, 80, { pointerType: "mouse" });
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  pointer(row, "pointerdown", 120, 100, { pointerId: 2, isPrimary: false });
  pointer(row, "pointerup", 170);
  expect(row.dataset.distance).toBe("0");
  expect(reply).not.toHaveBeenCalled();
});

test("text selection cancels an armed reply and keeps the native context menu", () => {
  const { row, reply } = setup();
  pointer(row, "pointerdown", 80);
  pointer(row, "pointermove", 170);
  const range = document.createRange();
  range.selectNodeContents(row.querySelector("p")!);
  act(() => {
    window.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  expect(row.dataset.distance).toBe("0");
  pointer(row, "pointerup", 170);
  expect(reply).not.toHaveBeenCalled();
  expect(fireEvent.contextMenu(row)).toBe(true);
});

test("a hold opens actions once and cannot also reply", async () => {
  const { row, reply, actions } = setup();
  pointer(row, "pointerdown", 80);
  await act(() => new Promise((resolve) => setTimeout(resolve, 480)));
  expect(actions).toHaveBeenCalledTimes(1);
  pointer(row, "pointermove", 170);
  fireEvent.contextMenu(row);
  pointer(row, "pointerup", 170);
  expect(actions).toHaveBeenCalledTimes(1);
  expect(row.dataset.distance).toBe("0");
  expect(reply).not.toHaveBeenCalled();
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
  const reply = () => {};
  function Row() {
    renders++;
    const { handlers } = useMessageTouch({ onReply: reply });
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
