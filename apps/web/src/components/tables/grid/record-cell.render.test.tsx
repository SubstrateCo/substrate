import "@/components/test-support";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const apps = { ready: true, entityEnabled: mock(() => true) };
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => apps,
}));
const requests = await import("@/api/tables/requests");
const queries: Parameters<typeof requests.queryTableRows>[0]["data"][] = [];
const reads: string[] = [];
await mock.module("@/api/tables/requests", () => ({
  ...requests,
  getTable: async ({ data }: Parameters<typeof requests.getTable>[0]) => {
    reads.push(data.tableId);
    return { table: { entityId: data.tableId, name: "Target", columns: [] } };
  },
  queryTableRows: async ({ data }: Parameters<typeof requests.queryTableRows>[0]) => {
    queries.push(data);
    return {
      rows: [
        {
          entityId: "target-row",
          tableEntityId: data.tableId,
          title: "Allowed row",
          version: 1,
          values: {},
        },
      ],
      nextCursor: null,
      schemaVersion: 1,
    };
  },
}));
const search = mock(async () => [{ id: "other-row", title: "Wrong table row" }]);
await mock.module("@/api/context/search", () => ({ searchContext: search }));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { RecordPicker } = await import("./record-cell");
const { fireEvent, render, waitFor } = await import("@testing-library/react");

test("searching records reuses the available types until app access changes", () => {
  const client = new QueryClient();
  const picker = () => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RecordPicker column={column} current={[]} value={[]} onChange={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const column = {
    id: "related",
    name: "Related",
    type: "record" as const,
    types: ["task" as const],
    multiple: false,
  };
  const ui = render(picker());
  const enabled = apps.entityEnabled;
  try {
    enabled.mockClear();
    const input = ui.getByPlaceholderText("Search tasks");
    fireEvent.change(input, { target: { value: "review" } });
    expect(ui.getByDisplayValue("review")).toBe(input);
    expect(enabled).not.toHaveBeenCalled();
    apps.entityEnabled = mock(() => false);
    ui.rerender(picker());
    expect(ui.getByText(/cannot be searched/)).toBeDefined();
  } finally {
    apps.entityEnabled = enabled;
    ui.unmount();
    client.clear();
  }
});

test("an exact-table record picker only reads candidates from its configured table", async () => {
  search.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const change = mock((_value: string[]) => {});
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RecordPicker
          column={{
            id: "related",
            name: "Related row",
            type: "record",
            types: ["table_row"],
            targetTableId: "target",
            multiple: false,
          }}
          current={[]}
          value={[]}
          onChange={change}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    await waitFor(() => expect(ui.getByRole("button", { name: "Allowed row" })).toBeDefined());
    expect(reads).toEqual(["target"]);
    expect(queries).toEqual([
      {
        organizationId: "org",
        tableId: "target",
        filters: [],
        sort: null,
        columnIds: [],
        cursor: undefined,
        limit: 20,
      },
    ]);
    expect(search).not.toHaveBeenCalled();
    expect(ui.queryByText("Wrong table row")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Allowed row" }));
    expect(change).toHaveBeenCalledWith(["target-row"]);
  } finally {
    ui.unmount();
    client.clear();
  }
});
