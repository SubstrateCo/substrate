import "@/components/test-support";
import type { TablesWrite } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { ActionPrompt } from "@/lib/agents/action-prompt";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { Button } = await import("@/components/ui/button");
// These tests cover the manual fallback when an agent prompt cannot be opened.
await mock.module("@/components/agents/prompts/use-agent-action", () => ({
  useAgentAction: () => (_prompt: ActionPrompt, fallback: () => void) => fallback(),
}));

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("./table-pane", () => ({ TablePane: () => null }));
await mock.module("./row-details", () => ({ RowDetailsContent: () => null }));
await mock.module("@/components/feedback/dialogs/name-dialog", () => ({
  NameDialog: ({
    onSave,
    onClose,
    error,
  }: {
    onSave: (name: string) => void;
    onClose: () => void;
    error: Error | null;
  }) => (
    <section aria-label="Create table dialog">
      {error && <p role="alert">Response lost after commit</p>}
      <Button onClick={() => onSave("Created")}>Create table</Button>
      <Button onClick={onClose}>Cancel creation</Button>
    </section>
  ),
}));
const requests = await import("@/api/tables/requests");
const reads = { list: 0, detail: 0, rows: 0 };
const writes: TablesWrite[] = [];
let loseResponse = false;
await mock.module("@/api/tables/requests", () => ({
  ...requests,
  listTables: async () => {
    reads.list++;
    return [];
  },
  getTable: async () => {
    reads.detail++;
    return {};
  },
  queryTableRows: async () => {
    reads.rows++;
    return { rows: [] };
  },
  mutateTables: async ({ data }: { data: TablesWrite }) => {
    writes.push(data);
    if (loseResponse) throw new Error("Response lost after commit");
    return { entityId: "created" };
  },
}));
const { QueryClient, QueryClientProvider, QueryObserver } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TablesWorkspace } = await import("./tables-workspace");
const { tableQueryOptions, tableRowsQueryOptions } = await import("@/queries/tables/options");

test("creating a table refreshes its list without invalidating another table's open detail or rows", async () => {
  reads.list = 0;
  reads.detail = 0;
  reads.rows = 0;
  loseResponse = false;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const detail = tableQueryOptions("org", "other");
  const rows = tableRowsQueryOptions("org", {
    tableId: "other",
    filters: [],
    sort: null,
    columnIds: [],
    limit: 10,
  });
  client.setQueryData([...detail.queryKey], {});
  client.setQueryData(rows.queryKey, { rows: [], nextCursor: null, schemaVersion: 1 });
  const stops = [new QueryObserver(client, detail), new QueryObserver(client, rows)].map(
    (observer) => observer.subscribe(() => {}),
  );
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.click(ui.getAllByRole("button", { name: "New table" })[0]!);
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Create table" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(reads).toEqual({ list: 2, detail: 0, rows: 0 });
    // The two existing detail/rows observers plus only the list for this screen.
    const observers = client
      .getQueryCache()
      .getAll()
      .reduce((total, query) => total + query.getObserversCount(), 0);
    expect(observers).toBe(3);
    expect(client.getQueryState(detail.queryKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(rows.queryKey)?.isInvalidated).toBe(false);
  } finally {
    ui.unmount();
    for (const stop of stops) stop();
    client.clear();
  }
});

test("a lost create response keeps the dialog's request identity through retry, but cancellation ends it", async () => {
  writes.length = 0;
  loseResponse = true;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  const submit = async () => {
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Create table" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  try {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.click(ui.getAllByRole("button", { name: "New table" })[0]!);
    await submit();
    expect(ui.getByRole("alert").textContent).toBe("Response lost after commit");
    await submit();
    const attempts = writes.filter((write) => write.action === "createTable");
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({ name: "Created", requestId: expect.any(String) });
    expect(attempts[1]).toEqual(attempts[0]);
    fireEvent.click(ui.getByRole("button", { name: "Cancel creation" }));
    expect(ui.queryByRole("region", { name: "Create table dialog" })).toBeNull();
    fireEvent.click(ui.getAllByRole("button", { name: "New table" })[0]!);
    loseResponse = false;
    await submit();
    const reopened = writes.filter((write) => write.action === "createTable");
    expect(reopened).toHaveLength(3);
    expect(reopened[2]).toMatchObject({ name: "Created" });
    expect(reopened[2]!.requestId).not.toBe(reopened[0]!.requestId);
    expect(ui.queryByRole("region", { name: "Create table dialog" })).toBeNull();
  } finally {
    loseResponse = false;
    ui.unmount();
    client.clear();
  }
});
