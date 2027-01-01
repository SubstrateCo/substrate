import type { FieldAvailability } from "@substrate/contracts/objects/availability";

import type { FocusItem } from "./inbox-model";
import { appProviders } from "@/components/test-support";
import { expect, mock, spyOn, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
const { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } =
  await import("@tanstack/react-router");
const objects = await import("@/api/objects");
const { TaskPreviewProvider } = await import("@/components/tasks/task-preview-provider");
const { FocusDetail } = await import("./inbox-focus");

test("Focus access details skip task permissions until switching to a task", async () => {
  const scope = { organizationId: "org", userId: "user" };
  const { Providers, client } = await appProviders({ scope });
  const response = Promise.withResolvers<FieldAvailability>();
  const read = spyOn(objects, "loadFieldAvailability").mockImplementation(() => response.promise);
  const decide = mock(() => {});
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  });
  const access: FocusItem = {
    kind: "access",
    request: {
      id: "request",
      resourceEntityId: "resource",
      title: "Customer records",
      requesterName: "Alex",
      level: "view",
      reason: "Review customer details",
      createdAt: "2027-01-01T00:00:00Z",
    },
  };
  const task: FocusItem = {
    kind: "work",
    work: {
      entityType: "task",
      entityId: "task",
      title: "Call customer",
      context: "Customer project",
      location: "project",
      dueDate: "2027-01-01",
      completion: null,
    },
  };
  const tree = (item: FocusItem) => (
    <Providers>
      <RouterContextProvider router={router}>
        <TaskPreviewProvider {...scope} enabled>
          <FocusDetail
            item={item}
            onBack={() => {}}
            decidingAccess={false}
            onAccessDecision={decide}
          />
        </TaskPreviewProvider>
      </RouterContextProvider>
    </Providers>
  );
  const view = render(tree(access));
  try {
    expect(view.getByRole("heading", { name: "Customer records" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Approve access" }));
    expect(decide).toHaveBeenCalledWith("request", "approve");
    expect(read).not.toHaveBeenCalled();

    view.rerender(tree(task));
    expect(view.getByRole("heading", { name: "Call customer" })).toBeTruthy();
    expect(view.queryByText("Customer project")).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      response.resolve({
        objectKey: "task",
        schemaVersion: 1,
        fields: [
          { id: "projectEntityId", operations: ["read"] },
          { id: "assigneeActorEntityId", operations: ["read"] },
        ],
      });
      await response.promise;
    });
    expect(await view.findByText("Customer project")).toBeTruthy();
    expect(view.getByText("Assigned to you")).toBeTruthy();
    expect(view.getByRole("link", { name: "Open task" })).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    read.mockRestore();
  }
});
