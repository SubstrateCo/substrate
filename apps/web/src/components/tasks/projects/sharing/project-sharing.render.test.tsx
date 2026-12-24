import "@/components/test-support";
import type { ReactNode } from "react";

import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/queries/tasks/use-project", () => ({
  useLoadedProject: () => ({
    resource: {
      data: {
        project: { name: "Project", audience: "private" },
        actors: [],
        members: [{ actorEntityId: "external", name: "Outside member", level: "view" }],
      },
    },
    capabilities: { canManageAccess: true },
  }),
}));
await mock.module("@/queries/tasks/mutations", () => ({
  useTasksMutation: () => ({ isPending: false, reset: () => {} }),
}));
await mock.module("../editor/project-discussion-agents", () => ({
  ProjectDiscussionAgents: () => null,
}));
await mock.module("@/components/records/management/share-access-sheet", () => ({
  ShareAccessSheet: ({
    people,
    tabs,
  }: {
    people: { entityId: string; name: string; email: string }[];
    tabs: { value: string; label: ReactNode }[];
  }) => (
    <section aria-label="People">
      {tabs.map((tab) => (
        <span key={tab.value}>{tab.label}</span>
      ))}
      {people.map((person) => (
        <p key={person.entityId}>
          {person.entityId}:{person.name}:{person.email || "no email"}
        </p>
      ))}
    </section>
  ),
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ProjectSharing } = await import("./project-sharing");
const { discussionAgentsQueryOptions } = await import("@/queries/messaging/discussion-agents");

test("a cached external project member remains identifiable without inventing an email", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(
    [...discussionAgentsQueryOptions("org", "project").queryKey],
    [{ id: "one" }, { id: "two" }],
  );
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ProjectSharing projectEntityId="project" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    fireEvent.click(ui.getByRole("button", { name: "Share" }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(ui.getByText("external:Outside member:no email")).toBeDefined();
    expect(ui.getByText("2")).toBeDefined();
  } finally {
    ui.unmount();
    client.clear();
  }
});
