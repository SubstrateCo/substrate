import "@/components/test-support";
import { useState } from "react";
import { createPortal } from "react-dom";

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { RecordPanelProvider } = await import("./record-panel-provider");
const { RecordPanelBar } = await import("./record-panel-bar");
const { PanelSection } = await import("./panel-section");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { Button } = await import("@/components/ui/button");
const { PageSheetContext } = await import("@/components/layout/sheet/page-sheet-context");

function FilePickerAction() {
  const [choosing, setChoosing] = useState(false);
  return (
    <>
      <Button onClick={() => setChoosing(true)}>Choose saved file</Button>
      {choosing &&
        createPortal(
          <section role="dialog" aria-label="File selection">
            Keep the selected file
          </section>,
          document.body,
        )}
    </>
  );
}

test("closing the task add popover keeps an action's file selection alive", () => {
  const view = render(
    <TooltipProvider>
      <RecordPanelProvider type="task">
        <RecordPanelBar />
        <PanelSection id="attachments" empty title="Attachments" add={<FilePickerAction />} />
      </RecordPanelProvider>
    </TooltipProvider>,
  );
  fireEvent.click(view.getByRole("button", { name: "Add to task" }));
  fireEvent.click(view.getByRole("button", { name: "Choose saved file" }));
  expect(view.getByRole("button", { name: "Add to task" }).getAttribute("aria-expanded")).toBe(
    "false",
  );
  expect(view.getByRole("dialog", { name: "File selection" }).textContent).toBe(
    "Keep the selected file",
  );
  view.unmount();
});

test("Escape closes the task when its add popover is already closed", () => {
  function TaskPanel() {
    const [open, setOpen] = useState(true);
    return open ? (
      <PageSheetContext.Provider value={{ label: "Task", onClose: () => setOpen(false) }}>
        <RecordPanelProvider type="task">
          <RecordPanelBar />
        </RecordPanelProvider>
      </PageSheetContext.Provider>
    ) : (
      <p role="status">Task closed</p>
    );
  }
  const view = render(
    <TooltipProvider>
      <TaskPanel />
    </TooltipProvider>,
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(view.getByRole("status").textContent).toBe("Task closed");
  expect(view.queryByRole("button", { name: "Add to task" })).toBeNull();
  view.unmount();
});
