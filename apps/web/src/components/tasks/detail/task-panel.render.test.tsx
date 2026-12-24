import "@/components/test-support";
import type { Task } from "../types";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { TaskDescription } = await import("./task-description");
const { TaskSubtasks } = await import("./task-subtasks");
const { preferences } = await import("@/lib/device-preferences");
const { TooltipProvider } = await import("@/components/ui/tooltip");

test("task panel remembers expanded instructions when another task opens", () => {
  preferences.taskDescriptionExpanded.write(false);
  const description = `Review the release checklist.\n\n${"Detailed acceptance criteria. ".repeat(20)}`;
  const view = render(<TaskDescription description={description} />);
  expect(view.queryByText(/Detailed acceptance criteria/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Show full description" }));
  expect(view.getByText(/Detailed acceptance criteria/)).toBeDefined();
  expect(preferences.taskDescriptionExpanded.read()).toBe(true);
  view.unmount();

  const next = render(
    <TaskDescription description={`Next task.\n\n${"Different instructions. ".repeat(25)}`} />,
  );
  expect(next.getByText(/Different instructions/)).toBeDefined();
  fireEvent.click(next.getByRole("button", { name: "Show less" }));
  expect(next.queryByText(/Different instructions/)).toBeNull();
  next.unmount();
});

test("task panel keeps short instructions visible and offers editing for an empty description", () => {
  const onEdit = mock(() => {});
  const view = render(<TaskDescription description="Check the contact form." />);
  expect(view.getByText("Check the contact form.")).toBeDefined();
  expect(view.queryByRole("button", { name: "Show full description" })).toBeNull();
  act(() => view.rerender(<TaskDescription description="" onEdit={onEdit} />));
  fireEvent.click(view.getByRole("button", { name: "Add a description" }));
  expect(onEdit).toHaveBeenCalledTimes(1);
  view.unmount();
});

test("task panel keeps unfinished subtasks actionable and lets people reopen completed and canceled work", () => {
  const task = (entityId: string, status: Task["status"]): Task => ({
    entityId,
    title: entityId,
    status,
    projectEntityId: "project",
    parentTaskEntityId: "parent",
    priority: "none",
    assigneeActorEntityId: null,
    dueDate: null,
  });
  const onSelect = mock(() => {});
  const view = render(
    <TooltipProvider>
      <TaskSubtasks
        showStatus
        tasks={[
          task("Done", "completed"),
          task("To do", "not_started"),
          task("Canceled work", "canceled"),
        ]}
        onSelect={onSelect}
      />
    </TooltipProvider>,
  );
  expect(view.queryByRole("button", { name: "Completed: Done" })).toBeNull();
  expect(view.queryByRole("button", { name: "Canceled: Canceled work" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Not started: To do" }));
  expect(onSelect).toHaveBeenLastCalledWith("To do");
  fireEvent.click(view.getByRole("button", { name: "2 completed or canceled" }));
  fireEvent.click(view.getByRole("button", { name: "Completed: Done" }));
  expect(onSelect).toHaveBeenLastCalledWith("Done");
  expect(view.getByRole("button", { name: "Canceled: Canceled work" })).toBeDefined();
  view.unmount();
});
