import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { WorkListRow } from "../work-list";
import { turn } from "@/lib/agent-work/test-support";
import type { WorkEntry } from "@/lib/agent-work/work-console";
import { agentActivityOptions, needsYouOptions } from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("./work-overview", () => ({
  WorkOverview: ({ history }: { history: WorkListRow[] }) => (
    <span>{history.map((row) => row.subject).join(",")}</span>
  ),
}));
await mock.module("@/components/layout/sheet/page-sheet", () => ({
  PageSheet: ({ children }: { children: ReactNode }) => children,
  PageSheetBody: () => null,
  PageSheetHeader: () => null,
}));
await mock.module("./work-detail", () => ({
  RemoveQueuedWork: () => null,
  StopWorkButton: () => null,
  WorkDetail: ({ entry }: { entry: WorkEntry }) => <span>Selected: {entry.subject}</span>,
}));
const { AgentActivity } = await import("./agent-activity");

test("agent activity reads only the visible history subjects once across parent renders", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  let reads = 0;
  const pages = Array.from({ length: 5 }, (_, index) => ({
    sessions: [],
    currentTurns: [],
    queue: [],
    turns: [turn({ id: String(index), itemIds: [`item-${index}`], status: "completed" })],
    subjects: {
      get [String(index)]() {
        reads++;
        return `Work ${index}`;
      },
    },
    nextCursor: null,
    refreshInMs: null,
  }));
  client.setQueryData<unknown>(agentActivityOptions("user", "org", "agent").queryKey, {
    pages,
    pageParams: pages.map((_, i) => i),
  });
  client.setQueryData<unknown>(needsYouOptions("user", "org").queryKey, { requests: [] });
  client.setQueryData(conversationsQueryOptions("org").queryKey, []);
  const panel = (name: string, selectedItemId?: string) => (
    <QueryClientProvider client={client}>
      <AgentActivity
        agentId="agent"
        name={name}
        selectedItemId={selectedItemId}
        onSelectTurn={() => {}}
        onSelectQueue={() => {}}
        onClearSelection={() => {}}
        onTranscript={() => {}}
        onMessage={() => {}}
      />
    </QueryClientProvider>
  );
  const view = render(panel("Agent"));
  try {
    view.rerender(panel("Renamed"));
    expect(view.getByText("Work 0")).toBeTruthy();
    expect(reads).toBe(1);
    view.rerender(panel("Renamed", "item-4"));
    expect(view.getByText("Selected: Work 4")).toBeTruthy();
    expect(view.getByText("Work 0")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
