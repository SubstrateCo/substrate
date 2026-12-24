import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ProjectRevocation } from "./project-revocation";
import { queryKeys } from "@/queries/keys";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

function review(remainingLevel: "view" | "edit" | null = null, archivedTasks = 0) {
  const client = new QueryClient();
  client.setQueryData(queryKeys.projectRevocation("org", "project", "member"), {
    accessVersion: 7,
    remainingLevel,
    assignedTasks: 2,
    archivedTasks,
  });
  const confirm = mock(() => {});
  const close = mock(() => {});
  const ui = render(
    <QueryClientProvider client={client}>
      <ProjectRevocation
        organizationId="org"
        projectEntityId="project"
        project="Private"
        person={{ entityId: "member", name: "Sam", email: "" }}
        pending={false}
        error={null}
        onClose={close}
        onConfirm={confirm}
      />
    </QueryClientProvider>,
  );
  return { ui, confirm, close };
}

test("only the explicit combined action sends unassignment intent and the reviewed version", () => {
  const { ui, confirm } = review();
  try {
    expect(ui.getByText(/unassign 2 tasks assigned to Sam or their agents/)).toBeDefined();
    fireEvent.click(ui.getByRole("button", { name: "Remove access and unassign tasks" }));
    expect(confirm).toHaveBeenCalledWith({ expectedAccessVersion: 7, unassignTasks: true });
  } finally {
    ui.unmount();
  }
});

for (const level of ["view", "edit"] as const)
  test(`removing a direct grant keeps workspace ${level} access and sends no unassignment intent`, () => {
    const { ui, confirm } = review(level);
    try {
      expect(ui.getByText(new RegExp(`can still ${level} this project`))).toBeDefined();
      expect(!!ui.queryByText(/includes deleting tasks/)).toBe(level === "edit");
      fireEvent.click(ui.getByRole("button", { name: "Remove direct access" }));
      expect(confirm).toHaveBeenCalledWith({ expectedAccessVersion: 7 });
    } finally {
      ui.unmount();
    }
  });

test("the owner reviews the archived subset before confirming assignment cleanup", () => {
  const { ui, confirm } = review(null, 1);
  try {
    expect(ui.getByText(/Archived tasks: 1 of 2. They will stay archived/)).toBeDefined();
    fireEvent.click(ui.getByRole("button", { name: "Remove access and unassign tasks" }));
    expect(confirm).toHaveBeenCalledWith({
      expectedAccessVersion: 7,
      unassignTasks: true,
      expectedArchivedTasks: 1,
    });
  } finally {
    ui.unmount();
  }
});
