import type { FieldAvailability } from "@substrate/contracts/objects/availability";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import type { ActionPrompt } from "@/lib/agents/action-prompt";
import { expect, mock, spyOn, test } from "bun:test";
const { act, fireEvent, render } = await import("@testing-library/react");
const { useIsFetching } = await import("@tanstack/react-query");
const objects = await import("@/api/objects");
const { fieldAvailabilityOptions } = await import("@/queries/objects/availability");
const { taskDestinationsOptions } = await import("@/queries/tasks/options");
await mock.module("@/components/agents/prompts/use-agent-action", () => ({
  useAgentAction: () => (_: ActionPrompt, fallback: () => void) => fallback(),
}));
await mock.module("@/queries/contact-records/mutations", () => ({
  useContactRecordMutation: () => ({ mutate: mock(), isPending: false }),
}));
await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const { TaskPreviewProvider } = await import("@/components/tasks/task-preview-provider");
const { NewFollowUp } = await import("./follow-ups");
const scope = { organizationId: "org", userId: "user", objectKey: "task" as const };
const catalog: FieldAvailability = {
  objectKey: "task",
  schemaVersion: 1,
  fields: [
    { id: "projectEntityId", operations: ["read"] },
    { id: "title", operations: ["read", "write"] },
  ],
};

test("an ordinary availability refetch preserves the actual follow-up draft and removes revoked fields", async () => {
  const next = Promise.withResolvers<FieldAvailability>();
  const read = spyOn(objects, "loadFieldAvailability").mockImplementation(() => next.promise);
  const { Providers, client } = await appProviders({ scope });
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  const key = fieldAvailabilityOptions(scope).queryKey;
  client.setQueryData(key, catalog);
  client.setQueryData(taskDestinationsOptions("org").queryKey, []);
  function RefreshState() {
    const fetching = useIsFetching();
    return <span>{fetching ? "Refreshing" : "Idle"}</span>;
  }
  const view = render(
    <Providers>
      <RefreshState />
      <TaskPreviewProvider organizationId="org" userId="user" enabled>
        <NewFollowUp entityId="contact" name="Customer" kind="contact" />
      </TaskPreviewProvider>
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "New follow-up" }));
    fireEvent.change(view.getByRole("textbox", { name: "Title" }), {
      target: { value: "Unsent follow-up" },
    });
    let refresh: Promise<void> | undefined;
    await act(async () => {
      refresh = client.invalidateQueries({ queryKey: key });
    });
    await view.findByText("Refreshing");
    expect(view.getByDisplayValue("Unsent follow-up")).toBeDefined();
    await act(async () => {
      next.resolve({ ...catalog, fields: [] });
      await refresh;
    });
    await view.findByText("Idle");
    expect(view.queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(view.queryByRole("button", { name: "New follow-up" })).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    read.mockRestore();
  }
});
