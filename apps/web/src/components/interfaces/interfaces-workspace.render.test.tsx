import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";
import type {
  InterfaceNode,
  InterfaceSnapshot,
  InterfaceSummary,
} from "@substrate/contracts/interfaces";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, mock, test } from "bun:test";

const listInterfacesMock = mock(async (): Promise<{ interfaces: InterfaceSummary[] }> => ({
  interfaces: [],
}));
const getInterfaceSnapshotMock = mock(async (): Promise<InterfaceSnapshot> => ({
  interfaceId: "ui-1",
  name: "Dinner service",
  description: "Live floor plan",
  version: 2,
  canShare: true,
  root: {
    type: "Stack",
    props: {},
    children: [{ id: "status", type: "Text", props: { text: "Table 4 ready" }, children: [] }],
  },
  unavailableSources: [],
}));
const previewInterfaceShareMock = mock(async () => ({ ready: true, missing: [] }));
const shareInterfaceMock = mock(async () => ({ interfaceId: "ui-1" }));

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    to,
    search,
    children,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    preload: _preload,
    resetScroll: _resetScroll,
    ...props
  }: {
    to: string;
    search?: object;
    children: ReactNode;
    activeOptions?: object;
    activeProps?: object;
    preload?: boolean | string;
    resetScroll?: boolean;
  }) => (
    <a href={to} data-search={search ? JSON.stringify(search) : undefined} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => () => {},
}));

await mock.module("@/api/interfaces/requests", () => ({
  listInterfaces: listInterfacesMock,
  getInterfaceSnapshot: getInterfaceSnapshotMock,
  previewInterfaceShare: previewInterfaceShareMock,
  shareInterface: shareInterfaceMock,
}));

function renderMockNode(node: InterfaceNode): ReactNode {
  return (
    <div key={node.id ?? node.type} data-node-type={node.type}>
      {node.props.text !== undefined && <span>{String(node.props.text)}</span>}
      {node.children.map((child) => renderMockNode(child))}
    </div>
  );
}

await mock.module("./renderer", () => ({
  InterfaceRenderer: ({ root }: { root: InterfaceNode }) => (
    <div data-testid="interface-renderer">{renderMockNode(root)}</div>
  ),
}));

await mock.module("@/components/records/related/related-panel", () => ({
  RelatedPanel: () => <div data-testid="related-panel" />,
}));

await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => true,
}));

const { InterfacesWorkspace } = await import("./interfaces-workspace");
const Providers = await appProviders();

beforeEach(() => {
  listInterfacesMock.mockReset();
  getInterfaceSnapshotMock.mockReset();
  previewInterfaceShareMock.mockReset();
  shareInterfaceMock.mockReset();
});

function renderWorkspace(props: { interfaceId?: string; query?: string } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const view = render(
    <Providers>
      <QueryClientProvider client={client}>
        <WorkspaceScopeContext value={{ organizationId: "org-1", userId: "user-1" }}>
          <InterfacesWorkspace
            interfaceId={props.interfaceId}
            query={props.query ?? ""}
            overview={!props.interfaceId}
          />
        </WorkspaceScopeContext>
      </QueryClientProvider>
    </Providers>,
  );
  return { client, view };
}

test("list view shows saved interfaces, links by interfaceId, and filters by search query", async () => {
  listInterfacesMock.mockResolvedValue({
    interfaces: [
      { interfaceId: "ui-1", name: "Dinner service", description: "Room seating", version: 3 },
      { interfaceId: "ui-2", name: "Weekly revenue", description: "Sales summary", version: 1 },
    ],
  });
  const { client, view } = renderWorkspace({ query: "seating" });
  try {
    const list = within(await view.findByRole("list", { name: "Interfaces" }));
    expect(list.getByText("Dinner service")).toBeTruthy();
    expect(list.queryByText("Weekly revenue")).toBeNull();
    const link = list.getByRole("link", { name: /Dinner service/ });
    expect(link.getAttribute("href")).toBe("/interfaces");
    expect(JSON.parse(link.getAttribute("data-search")!)).toMatchObject({
      workspaceId: "org-1",
      interfaceId: "ui-1",
    });
  } finally {
    view.unmount();
    client.clear();
  }
});

test("detail view renders snapshot via InterfaceRenderer, warns on unavailable optional sources, and supports manual refresh", async () => {
  listInterfacesMock.mockResolvedValue({
    interfaces: [{ interfaceId: "ui-1", name: "Dinner service", description: "", version: 1 }],
  });
  let load = 0;
  getInterfaceSnapshotMock.mockImplementation(async () => {
    load += 1;
    return {
      interfaceId: "ui-1",
      name: "Dinner service",
      description: "Live floor plan",
      version: load,
      canShare: true,
      root: {
        type: "Stack",
        props: {},
        children: [
          {
            id: "text",
            type: "Text",
            props: { text: load === 1 ? "Initial seating" : "Updated seating" },
            children: [],
          },
        ],
      },
      unavailableSources: load === 1 ? ["vip_notes"] : [],
    };
  });
  const { client, view } = renderWorkspace({ interfaceId: "ui-1" });
  try {
    expect(await view.findByText("Initial seating")).toBeTruthy();
    expect(view.getByRole("alert").textContent).toContain("vip_notes");

    fireEvent.click(view.getByRole("button", { name: "Refresh" }));
    expect(await view.findByText("Updated seating")).toBeTruthy();
    await waitFor(() => expect(view.queryByRole("alert")).toBeNull());
  } finally {
    view.unmount();
    client.clear();
  }
});

test("access revocation during refresh removes previously rendered private snapshot content and shows restricted state", async () => {
  listInterfacesMock.mockResolvedValue({
    interfaces: [{ interfaceId: "ui-1", name: "Private metrics", description: "", version: 1 }],
  });
  let allowed = true;
  getInterfaceSnapshotMock.mockImplementation(async () => {
    if (!allowed)
      throw new ApiError(
        "FORBIDDEN",
        "A required data source is unavailable. Ask the owner to review access.",
        403,
      );
    return {
      interfaceId: "ui-1",
      name: "Private metrics",
      description: "",
      version: 1,
      canShare: true,
      root: {
        type: "Text",
        props: { text: "Confidential Q4 margin" },
        children: [],
      },
      unavailableSources: [],
    };
  });
  const { client, view } = renderWorkspace({ interfaceId: "ui-1" });
  try {
    expect(await view.findByText("Confidential Q4 margin")).toBeTruthy();
    allowed = false;
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Refresh" }));
    });
    expect(await view.findByText("Interface unavailable")).toBeTruthy();
    expect(
      view.getByText("A required data source is unavailable. Ask the owner to review access."),
    ).toBeTruthy();
    expect(view.queryByText("Confidential Q4 margin")).toBeNull();
    expect(view.queryByRole("button", { name: "Try again" })).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("transient server failure shows retryable error state", async () => {
  listInterfacesMock.mockResolvedValue({ interfaces: [] });
  let failing = true;
  getInterfaceSnapshotMock.mockImplementation(async () => {
    if (failing) throw new Error("Temporary outage");
    return {
      interfaceId: "ui-1",
      name: "Recovered view",
      description: "",
      version: 1,
      canShare: true,
      root: { type: "Text", props: { text: "Back online" }, children: [] },
      unavailableSources: [],
    };
  });
  const { client, view } = renderWorkspace({ interfaceId: "ui-1" });
  try {
    expect(await view.findByText("Couldn’t load interface")).toBeTruthy();
    failing = false;
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(await view.findByText("Back online")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
