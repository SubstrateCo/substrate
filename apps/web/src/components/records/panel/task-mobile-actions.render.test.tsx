import "@/components/test-support";
import { useState } from "react";
import { createPortal } from "react-dom";

import { fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const media = { ...(await import("@/hooks/media/use-media-query")) };
await mock.module("@/hooks/media/use-media-query", () => ({ ...media, useMinWidth: () => false }));
const { RecordPanelProvider } = await import("./record-panel-provider");
const { RecordPanelBar } = await import("./record-panel-bar");
const { useRecordPanel } = await import("./record-panel-context");
const { PanelSection } = await import("./panel-section");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { Button } = await import("@/components/ui/button");

function TaskHeader() {
  const panel = useRecordPanel()!;
  const [action, setAction] = useState("");
  return (
    <>
      <div role="group" aria-label="Header">
        <RecordPanelBar>
          <Button onClick={() => setAction("Editing task")}>Edit task</Button>
        </RecordPanelBar>
        <Button>Close task</Button>
      </div>
      {panel.discussionBar &&
        createPortal(
          <Button onClick={() => setAction("Discussion opened")}>Open discussion</Button>,
          panel.discussionBar,
        )}
      <PanelSection
        id="subtasks"
        title="Subtasks"
        empty
        add={<Button onClick={() => setAction("Adding subtask")}>Add subtask</Button>}
      />
      {action && <p role="status">{action}</p>}
    </>
  );
}

test("mobile task chat opens directly while editing and add actions stay in the overflow", () => {
  const view = render(
    <TooltipProvider>
      <RecordPanelProvider type="task">
        <TaskHeader />
      </RecordPanelProvider>
    </TooltipProvider>,
  );
  const header = within(view.getByRole("group", { name: "Header" }));
  expect(header.queryByRole("button", { name: "Edit task" })).toBeNull();
  expect(header.queryByRole("button", { name: "Add subtask" })).toBeNull();
  fireEvent.click(header.getByRole("button", { name: "Open discussion" }));
  expect(view.getByRole("status").textContent).toBe("Discussion opened");
  fireEvent.click(header.getByRole("button", { name: "Task actions" }));
  const menu = within(view.getByRole("dialog", { name: "Task actions" }));
  fireEvent.click(menu.getByRole("button", { name: "Edit task" }));
  expect(view.getByRole("status").textContent).toBe("Editing task");
  expect(header.getByRole("button", { name: "Task actions" }).getAttribute("aria-expanded")).toBe(
    "false",
  );
  fireEvent.click(header.getByRole("button", { name: "Task actions" }));
  fireEvent.click(menu.getByRole("button", { name: "Add subtask" }));
  expect(view.getByRole("status").textContent).toBe("Adding subtask");
  view.unmount();
});
