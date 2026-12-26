import "@/components/test-support";
import type { TablesWrite } from "@substrate/contracts/tables/input";

import type { NavigateOptions } from "@tanstack/react-router";

import type { ReactNode } from "react";

import type { FilterField, FilterValue } from "@/components/filters";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
const { useState } = await import("react");
const { Button } = await import("@/components/ui/button");
type ListFilterProps = {
  fields: readonly FilterField[];
  value: FilterValue;
  onValueChange: (value: FilterValue) => void;
};
let listFilterProps: ListFilterProps;
const filters = await import("@/components/filters");
await mock.module("@/components/filters", () => ({
  ...filters,
  // Exercise the workspace's filter state, not Radix focus and portal lifetimes.
  FilterBar: (props: ListFilterProps) => {
    listFilterProps = props;
    return (
      <>
        <Button
          onClick={() =>
            props.onValueChange({
              ...props.value,
              archived: { operator: "is", values: ["true"] },
            })
          }
        >
          Show archived tables
        </Button>
        <Button onClick={() => props.onValueChange({})}>Clear table filters</Button>
      </>
    );
  },
}));

const router = await import("@tanstack/react-router");
const navigations: NavigateOptions[] = [];
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => (target: NavigateOptions) => navigations.push(target),
  Link: ({
    children,
    search,
    "aria-current": current,
  }: {
    children: ReactNode;
    search?: unknown;
    "aria-current"?: "page";
  }) => (
    <a href="#" data-search={JSON.stringify(search)} aria-current={current}>
      {children}
    </a>
  ),
}));
let desktop = false;
await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => desktop,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
let sidebar: {
  entityType: string;
  items: {
    id: string;
    name: string;
    link: object;
    children?: { id: string; name: string; link: object }[];
  }[];
  selectedId?: string;
  selectedChildId?: string;
};
await mock.module("@/components/record-sidebar/record-sidebar-groups", () => ({
  RecordSidebarGroups: (props: typeof sidebar) => {
    sidebar = props;
    return null;
  },
}));
await mock.module("./table-pane", () => ({
  TablePane: ({ viewId }: { viewId?: string }) => {
    const [initialQuery] = useState(viewId ?? "All rows");
    return <output aria-label="Initial row query">{initialQuery}</output>;
  },
}));
await mock.module("./row-details", () => ({ RowDetailsContent: () => null }));
let relationshipMapMounts = 0;
await mock.module("./relationships-map", () => ({
  TableRelationships: ({ onClose }: { onClose: () => void }) => {
    relationshipMapMounts++;
    return (
      <section aria-label="Desktop relationship map">
        <Button onClick={onClose}>Back to tables</Button>
      </section>
    );
  },
}));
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
const { tableQueryOptions, tableRowQueryOptions, tableRowsQueryOptions, tablesQueryOptions } =
  await import("@/queries/tables/options");

test("mobile relationships show a desktop notice without mounting the data-fetching canvas", () => {
  desktop = false;
  relationshipMapMounts = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, []);
  const view = (relationships = false) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" relationships={relationships} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(view());
  try {
    navigations.length = 0;
    fireEvent.click(ui.getByRole("button", { name: "Relationship map" }));
    expect(navigations.at(-1)).toMatchObject({
      to: "/tables",
      search: { workspaceId: "org", relationships: true },
    });
    ui.rerender(view(true));
    expect(ui.getByText("View relationships on desktop")).toBeDefined();
    expect(relationshipMapMounts).toBe(0);
    expect(ui.queryByRole("region", { name: "Desktop relationship map" })).toBeNull();
    const back = ui.getByRole("link", { name: "Back to tables" });
    expect(JSON.parse(back.getAttribute("data-search")!)).toEqual({
      workspaceId: "org",
      overview: true,
    });
    ui.rerender(view());
    expect(ui.queryByText("View relationships on desktop")).toBeNull();
    desktop = true;
    ui.rerender(view(true));
    expect(ui.getByRole("region", { name: "Desktop relationship map" })).toBeDefined();
    navigations.length = 0;
    fireEvent.click(ui.getByRole("button", { name: "Back to tables" }));
    expect(navigations.at(-1)).toMatchObject({
      to: "/tables",
      search: { workspaceId: "org", overview: true },
    });
    desktop = false;
    ui.rerender(view(true));
    expect(ui.queryByRole("region", { name: "Desktop relationship map" })).toBeNull();
    expect(ui.getByText("View relationships on desktop")).toBeDefined();
  } finally {
    desktop = false;
    ui.unmount();
    client.clear();
  }
});

test("URL-selected relationships clear other active selections and preserve filters in navigation", () => {
  desktop = true;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, []);
  const view = (relationships: boolean) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace
          query="Clients"
          rows="gt:2"
          overview
          relationships={relationships}
          tableId={relationships ? "previous" : undefined}
          viewId={relationships ? "saved-view" : undefined}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(view(true));
  try {
    const navigation = ui.getByRole("navigation", { name: "Tables navigation" });
    const all = ui.getByRole("link", { name: "All tables" });
    const relationships = ui.getByRole("button", { name: "Relationship map" });
    expect(navigation.contains(all)).toBe(true);
    expect(navigation.contains(relationships)).toBe(false);
    expect(relationships.getAttribute("aria-pressed")).toBe("true");
    expect(all.getAttribute("aria-current")).toBeNull();
    expect(sidebar.selectedId).toBeUndefined();
    expect(sidebar.selectedChildId).toBeUndefined();
    navigations.length = 0;
    fireEvent.click(relationships);
    expect(navigations.at(-1)).toMatchObject({
      to: "/tables",
      search: {
        workspaceId: "org",
        search: "Clients",
        rows: "gt:2",
        relationships: true,
      },
    });
    expect(JSON.parse(all.getAttribute("data-search")!)).toEqual({
      workspaceId: "org",
      overview: true,
      search: "Clients",
      rows: "gt:2",
    });
    ui.rerender(view(false));
    expect(ui.getByRole("link", { name: "All tables" }).getAttribute("aria-current")).toBe("page");
    expect(ui.getByRole("button", { name: "Relationship map" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(ui.queryByRole("region", { name: "Desktop relationship map" })).toBeNull();
  } finally {
    desktop = false;
    ui.unmount();
    client.clear();
  }
});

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
    // The sidebar and overview share one list observer.
    const observers = client
      .getQueryCache()
      .find({ queryKey: tablesQueryOptions("org").queryKey })
      ?.getObserversCount();
    expect(observers).toBe(1);
    expect(client.getQueryState(detail.queryKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(rows.queryKey)?.isInvalidated).toBe(false);
  } finally {
    ui.unmount();
    for (const stop of stops) stop();
    client.clear();
  }
});

test("overview filters do not remove sidebar items and a row-only deep link selects its owning table", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, [
    {
      entityId: "first",
      name: "First",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      rowCount: 2,
      schemaVersion: 1,
      archived: false,
      views: [],
    },
    {
      entityId: "second",
      name: "Second",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      rowCount: 20,
      schemaVersion: 1,
      archived: false,
      views: [],
    },
  ]);
  client.setQueryData(tableRowQueryOptions("org", "row").queryKey, {
    entityId: "row",
    tableEntityId: "second",
    title: "Row",
    version: 1,
    values: {},
  });
  client.setQueryData(tableQueryOptions("org", "second").queryKey, {
    table: {
      entityId: "second",
      organizationId: "org",
      entityType: "table",
      archived: false,
      name: "Second",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      schemaVersion: 1,
      rowCount: 20,
      columns: [],
      primaryColumnId: null,
      members: [],
      level: "owner",
      views: [],
    },
  });
  const view = (rowId?: string) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="First" rows="lt:10" rowId={rowId} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(view());
  try {
    expect(ui.queryByText("First")).not.toBeNull();
    expect(ui.queryByText("Second")).toBeNull();
    expect(sidebar.entityType).toBe("table");
    expect(sidebar.items.map((item) => item.id)).toEqual(["first", "second"]);
    expect(sidebar.items[1]?.link).toMatchObject({
      search: { tableId: "second", overview: false, search: "First", rows: "lt:10" },
    });
    ui.rerender(view("row"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sidebar.selectedId).toBe("second");
    expect(sidebar.items.map((item) => item.id)).toEqual(["first", "second"]);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("table overview deep links retain filters when returning to the mobile grouped sidebar", () => {
  desktop = false;
  navigations.length = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, []);
  const view = (overview?: boolean, filtering = true) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace
          query={filtering ? "First" : ""}
          rows={filtering ? "lt:10" : undefined}
          overview={overview}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(view(undefined, false));
  try {
    expect(ui.getByRole("link", { name: "All tables" }).getAttribute("aria-current")).toBeNull();
    ui.rerender(view());
    const all = ui.getByRole("link", { name: "All tables" });
    expect(all.getAttribute("aria-current")).toBe("page");
    expect(JSON.parse(all.getAttribute("data-search")!)).toEqual({
      workspaceId: "org",
      overview: true,
      search: "First",
      rows: "lt:10",
    });
    fireEvent.click(ui.getByRole("button", { name: "Back to tables" }));
    expect(navigations.at(-1)).toMatchObject({
      to: "/tables",
      search: { workspaceId: "org", overview: false, search: "First", rows: "lt:10" },
    });
    ui.rerender(view(false));
    expect(ui.getByRole("link", { name: "All tables" }).getAttribute("aria-current")).toBeNull();
    desktop = true;
    ui.rerender(view(false));
    expect(ui.getByRole("link", { name: "All tables" }).getAttribute("aria-current")).toBe("page");
  } finally {
    desktop = false;
    ui.unmount();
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

test("the shared Status filter reveals archived tables and clearing it returns to active tables", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, [
    {
      entityId: "active",
      name: "Live tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      archived: false,
      rowCount: 2,
      schemaVersion: 1,
      views: [],
    },
    {
      entityId: "archived",
      name: "Old tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      archived: true,
      rowCount: 3,
      schemaVersion: 1,
      views: [],
    },
  ]);
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" overview />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(ui.getByRole("link", { name: "Live tracker" })).toBeDefined();
    expect(ui.queryByRole("link", { name: "Old tracker" })).toBeNull();
    expect(listFilterProps.fields.find((field) => field.id === "archived")).toMatchObject({
      label: "Status",
      kind: "option",
      options: [
        { value: "false", label: "Active" },
        { value: "true", label: "Archived" },
      ],
    });
    fireEvent.click(ui.getByRole("button", { name: "Show archived tables" }));
    expect(ui.getByRole("link", { name: "Old tracker" })).toBeDefined();
    expect(ui.queryByRole("link", { name: "Live tracker" })).toBeNull();
    expect(listFilterProps.value.archived).toEqual({ operator: "is", values: ["true"] });
    fireEvent.click(ui.getByRole("button", { name: "Clear table filters" }));
    expect(ui.getByRole("link", { name: "Live tracker" })).toBeDefined();
    expect(ui.queryByRole("link", { name: "Old tracker" })).toBeNull();
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("saved view sidebar children come from the table list without per-table reads", () => {
  reads.list = 0;
  reads.detail = 0;
  reads.rows = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tablesQueryOptions("org").queryKey, [
    {
      entityId: "tracker",
      name: "Tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      archived: false,
      rowCount: 8,
      schemaVersion: 1,
      views: [
        { id: "open", name: "Open work" },
        { id: "done", name: "Done work" },
      ],
    },
  ]);
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(reads).toEqual({ list: 0, detail: 0, rows: 0 });
    expect(sidebar.items[0]?.children).toMatchObject([
      {
        id: "open",
        name: "Open work",
        link: {
          search: { workspaceId: "org", tableId: "tracker", viewId: "open", overview: false },
        },
      },
      {
        id: "done",
        name: "Done work",
        link: {
          search: { workspaceId: "org", tableId: "tracker", viewId: "done", overview: false },
        },
      },
    ]);
    expect(sidebar.items[0]?.link).toMatchObject({
      search: { workspaceId: "org", tableId: "tracker", overview: false },
    });
    expect(sidebar.items[0]?.link).not.toHaveProperty("search.viewId");
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("saved view route changes reset the row query on sidebar selection and back or forward", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const views = [
    { id: "open", name: "Open work" },
    { id: "done", name: "Done work" },
  ];
  client.setQueryData(tablesQueryOptions("org").queryKey, [
    {
      entityId: "tracker",
      name: "Tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      archived: false,
      rowCount: 8,
      schemaVersion: 1,
      views,
    },
  ]);
  client.setQueryData(tableQueryOptions("org", "tracker").queryKey, {
    table: {
      entityId: "tracker",
      organizationId: "org",
      entityType: "table",
      name: "Tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      archived: false,
      schemaVersion: 1,
      rowCount: 8,
      columns: [],
      primaryColumnId: null,
      members: [],
      level: "owner",
      views: views.map((view) => ({ ...view, filters: [], sort: null, visibleColumnIds: [] })),
    },
  });
  const tree = (viewId?: string) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablesWorkspace query="" tableId="tracker" viewId={viewId} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(tree());
  try {
    expect(ui.getByLabelText("Initial row query").textContent).toBe("All rows");
    for (const id of ["open", "done", "open", undefined, "done"]) {
      ui.rerender(tree(id));
      expect(ui.getByLabelText("Initial row query").textContent).toBe(id ?? "All rows");
      expect(sidebar.selectedId).toBe("tracker");
      expect(sidebar.selectedChildId).toBe(id);
    }
  } finally {
    ui.unmount();
    client.clear();
  }
});
