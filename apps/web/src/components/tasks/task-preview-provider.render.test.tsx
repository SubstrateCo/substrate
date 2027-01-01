import { appProviders } from "@/components/test-support";
import { expect, spyOn, test } from "bun:test";

const { act, render } = await import("@testing-library/react");
const objects = await import("@/api/objects");
const { TaskPreviewProvider } = await import("./task-preview-provider");
const { useTaskPreviewFields } = await import("./task-preview-fields");
const { fieldAvailabilityOptions } = await import("@/queries/objects/availability");

function Preview({ needed = true }: { needed?: boolean }) {
  const display = useTaskPreviewFields(needed);
  return <span>{display.status ? "In progress" : "Task"}</span>;
}

test("only the first task preview starts the shared permission read", async () => {
  const scope = { organizationId: "org", userId: "user" };
  const { Providers, client } = await appProviders({ scope });
  const read = spyOn(objects, "loadFieldAvailability").mockResolvedValue({
    objectKey: "task",
    schemaVersion: 1,
    fields: [{ id: "status", operations: ["read"] }],
  });
  const tree = (show: boolean, enabled = true) => (
    <Providers>
      <TaskPreviewProvider {...scope} enabled={enabled}>
        <Preview needed={show} />
      </TaskPreviewProvider>
    </Providers>
  );
  const view = render(tree(false));
  try {
    expect(read).not.toHaveBeenCalled();
    view.rerender(tree(true));
    expect(await view.findByText("In progress")).toBeTruthy();
    view.rerender(tree(false));
    view.rerender(tree(true));
    expect(view.getByText("In progress")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
    view.rerender(tree(true, false));
    expect(view.getByText("Task")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
    read.mockRestore();
  }
});

test("task previews keep permission revocations live while no preview needs fields", async () => {
  const scope = { organizationId: "org", userId: "user" };
  const { Providers, client } = await appProviders({ scope });
  const read = spyOn(objects, "loadFieldAvailability").mockResolvedValue({
    objectKey: "task",
    schemaVersion: 1,
    fields: [{ id: "status", operations: ["read"] }],
  });
  const tree = (show: boolean) => (
    <Providers>
      <TaskPreviewProvider {...scope} enabled>
        {show && <Preview />}
      </TaskPreviewProvider>
    </Providers>
  );
  const view = render(tree(true));
  try {
    expect(await view.findByText("In progress")).toBeTruthy();
    view.rerender(tree(false));
    read.mockResolvedValue({ objectKey: "task", schemaVersion: 1, fields: [] });
    await act(async () => {
      await client.invalidateQueries({
        queryKey: fieldAvailabilityOptions({ ...scope, objectKey: "task" }).queryKey,
      });
    });
    expect(read).toHaveBeenCalledTimes(2);
    view.rerender(tree(true));
    expect(view.getByText("Task")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
    read.mockRestore();
  }
});

test("a late task permission response cannot reveal fields while tasks are disabled", async () => {
  const scope = { organizationId: "org", userId: "user" };
  const { Providers, client } = await appProviders({ scope });
  const response =
    Promise.withResolvers<Awaited<ReturnType<typeof objects.loadFieldAvailability>>>();
  const read = spyOn(objects, "loadFieldAvailability").mockImplementation(() => response.promise);
  const tree = (enabled: boolean) => (
    <Providers>
      <TaskPreviewProvider {...scope} enabled={enabled}>
        <Preview />
      </TaskPreviewProvider>
    </Providers>
  );
  const view = render(tree(false));
  try {
    expect(read).not.toHaveBeenCalled();
    view.rerender(tree(true));
    expect(read).toHaveBeenCalledTimes(1);
    view.rerender(tree(false));
    await act(async () => {
      response.resolve({
        objectKey: "task",
        schemaVersion: 1,
        fields: [{ id: "status", operations: ["read"] }],
      });
      await response.promise;
    });
    expect(view.getByText("Task")).toBeTruthy();
    expect(view.queryByText("In progress")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    read.mockRestore();
  }
});
