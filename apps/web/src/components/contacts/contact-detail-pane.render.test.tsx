import "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const { ContactDetailPane } = await import("./contact-detail-pane");
afterEach(cleanup);

test("Escape closes the current contact after its mounted popover closes", () => {
  const previous = mock(() => {});
  const current = mock(() => {});
  const pane = (onClose: () => void, open: boolean) => (
    <ContactDetailPane label="Contact" onClose={onClose}>
      <div role="dialog" data-slot="popover-content" data-state={open ? "open" : "closed"}>
        Add to contact
      </div>
    </ContactDetailPane>
  );
  const listener = spyOn(document, "addEventListener");
  try {
    const view = render(pane(previous, true));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(previous).not.toHaveBeenCalled();
    view.rerender(pane(current, false));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(listener.mock.calls.filter(([type]) => type === "keydown")).toHaveLength(1);
    expect(current).toHaveBeenCalledTimes(1);
  } finally {
    listener.mockRestore();
  }
});

test("Escape returns focus from contact details to the opening record", () => {
  const list = render(<a href="#ada">Ada</a>);
  const link = list.getByRole("link", { name: "Ada" });
  link.focus();
  const view = render(
    <ContactDetailPane label="Contact" onClose={() => view.unmount()}>
      Ada
    </ContactDetailPane>,
  );
  const pane = view.getByRole("dialog", { name: "Contact" });
  expect(document.activeElement).toBe(pane);
  fireEvent.keyDown(pane, { key: "Escape" });
  expect(document.activeElement === link).toBe(true);
});
