import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let crmEnabled = true;
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => ({ enabled: (app: string) => app !== "crm" || crmEnabled }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    children,
    to: _to,
    search: _search,
    resetScroll: _resetScroll,
    ...props
  }: {
    children: ReactNode;
    to?: string;
    search?: object;
    resetScroll?: boolean;
  }) => (
    <a href="/record" {...props}>
      {children}
    </a>
  ),
}));
const tasks = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...tasks,
  getAssignedTasks: async () => {
    throw new Error("Refresh unavailable");
  },
}));
const deals = { ...(await import("@/api/crm/requests")) };
await mock.module("@/api/crm/requests", () => ({
  ...deals,
  getOwnedDeals: async () => {
    throw new Error("Refresh unavailable");
  },
}));
const { AssignedWork } = await import("./inbox-assigned");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const tasksKey = [...queryKeys.responsible("org"), "tasks"];
const dealsKey = [...queryKeys.responsible("org"), "deals"];
const task = {
  entityId: "task",
  title: "Later task",
  projectEntityId: "project",
  projectName: "Project",
  status: "in_progress",
  dueDate: "2026-12-08",
};
const deal = {
  entityId: "deal",
  title: "Earlier deal",
  companyName: "Company",
  stageName: "Proposal",
  amount: null,
  currency: "USD",
  expectedCloseDate: "2026-12-04",
};

function setup() {
  crmEnabled = true;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tasksKey, {
    items: [task, { ...task, entityId: "undated", title: "Undated task", dueDate: null }],
    hasMore: false,
  });
  client.setQueryData(dealsKey, { items: [deal], hasMore: false });
  function Content() {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <AssignedWork today="2026-12-03" />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Content />);
  return { client, view, Content };
}

test("failed assignment refreshes keep the loaded work instead of replacing it with a missing-work error", async () => {
  const { client, view } = setup();
  try {
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.responsible("org") });
    });
    await waitFor(() => expect(client.getQueryState(tasksKey)?.status).toBe("error"));
    expect(client.getQueryState(dealsKey)?.status).toBe("error");
    expect(view.getByText("Later task")).toBeTruthy();
    expect(view.getByText("Earlier deal")).toBeTruthy();
    expect(view.queryByText("Couldn't load your work")).toBeNull();
    expect(view.queryByText("Some assigned work may be missing.")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("an independently refreshed deal reorders with tasks by due date while undated work stays last", async () => {
  const { client, view } = setup();
  const titles = () =>
    [...view.container.querySelectorAll("[data-inbox-row]")].map((row) =>
      ["Later task", "Earlier deal", "Undated task"].find((title) =>
        row.textContent.includes(title),
      ),
    );
  try {
    expect(titles()).toEqual(["Earlier deal", "Later task", "Undated task"]);
    act(() => {
      client.setQueryData(dealsKey, {
        items: [{ ...deal, expectedCloseDate: "2026-12-09" }],
        hasMore: false,
      });
    });
    await waitFor(() => expect(titles()).toEqual(["Later task", "Earlier deal", "Undated task"]));
  } finally {
    view.unmount();
    client.clear();
  }
});

test("disabling CRM removes cached deal assignments without removing task assignments", () => {
  const { client, view, Content } = setup();
  try {
    expect(view.getByText("Earlier deal")).toBeTruthy();
    crmEnabled = false;
    act(() => view.rerender(<Content />));
    expect(view.queryByText("Earlier deal")).toBeNull();
    expect(view.getByText("Later task")).toBeTruthy();
  } finally {
    crmEnabled = true;
    view.unmount();
    client.clear();
  }
});
