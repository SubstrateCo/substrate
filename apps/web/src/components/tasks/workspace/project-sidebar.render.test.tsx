import "@/components/test-support";
import type { ReactNode } from "react";

import type { Project } from "../types";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/components/links/intent-link", () => ({
  IntentLink: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
let sidebar: {
  entityType: string;
  items: { id: string; name: string; link: object; intent?: object }[];
  selectedId?: string;
  onSelect: (id: string) => void;
};
await mock.module("@/components/record-sidebar/record-sidebar-groups", () => ({
  RecordSidebarGroups: (props: typeof sidebar) => {
    sidebar = props;
    return null;
  },
}));
const restored: string[] = [];
await mock.module("../archive/archive-actions", () => ({
  useProjectRestore: () => ({
    restore: (id: string) => restored.push(id),
  }),
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { PageLayout } = await import("@/components/layout/page-layout");
const { archivedProjectsQueryOptions } = await import("@/queries/tasks/options");
const { ProjectSidebar } = await import("./project-sidebar");

test("grouped project navigation stays available without active projects and preserves archive restore", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const archived: Project = {
    entityId: "archived",
    name: "Archived project",
    description: "",
    taskLabels: [],
    level: "owner",
    archivedAt: "2026-12-01T00:00:00Z",
  };
  client.setQueryData(archivedProjectsQueryOptions("org").queryKey, [
    {
      ...archived,
      organizationId: "org",
      entityType: "project",
      audience: "private",
      image: null,
      archivedAt: archived.archivedAt ?? null,
      archivedByActorEntityId: null,
    },
  ]);
  restored.length = 0;
  const selected: string[] = [];
  const view = (projects: Project[]) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <PageLayout id="tasks" aria-label="Tasks" mobileView="sidebar">
          <ProjectSidebar
            projects={projects}
            selectedId="archived"
            loading={false}
            onCreate={() => {}}
            onSelect={(id) => selected.push(id)}
          />
        </PageLayout>
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(view([]));
  try {
    expect(sidebar.entityType).toBe("project");
    expect(sidebar.items).toEqual([]);
    expect(sidebar.selectedId).toBe("archived");
    fireEvent.click(ui.getByRole("button", { name: "Restore Archived project" }));
    expect(restored).toEqual(["archived"]);
    ui.rerender(view([{ ...archived, entityId: "active", name: "Active", archivedAt: null }]));
    expect(sidebar.items.map((item) => item.id)).toEqual(["active"]);
    expect(sidebar.items[0]?.intent).toEqual({
      organizationId: "org",
      kind: "project",
      id: "active",
      enabled: true,
    });
    sidebar.onSelect("active");
    expect(selected).toEqual(["active"]);
    const unnamed = { ...archived, entityId: "unnamed", archivedAt: null };
    Reflect.deleteProperty(unnamed, "name");
    ui.rerender(view([unnamed]));
    expect(sidebar.items.map(({ id, name }) => [id, name])).toEqual([
      ["unnamed", "Untitled project"],
    ]);
    expect(ui.queryByRole("button", { name: "Restore Archived project" })).not.toBeNull();
  } finally {
    ui.unmount();
    client.clear();
  }
});
