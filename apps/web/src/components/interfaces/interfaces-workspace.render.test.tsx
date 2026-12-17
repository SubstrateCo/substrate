import "@/components/test-support";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("./catalog/registry", () => ({ interfaceRegistry: {} }));
const pass = ({ children }: { children: ReactNode }) => children;
await mock.module("@json-render/react", () => ({
  ActionProvider: pass,
  StateProvider: pass,
  ValidationProvider: pass,
  VisibilityProvider: pass,
  Renderer: () => <p>Interface output</p>,
  useActions: () => ({}),
}));
await mock.module("./use-interface-runtime", () => ({
  useInterfaceRuntime: () => ({
    store: {},
    handlers: {},
    run: { running: 0, error: null },
    refresh: () => {},
  }),
}));
await mock.module("@/components/records/management/share-access-sheet", () => ({
  ShareAccessSheet: ({
    people,
    canManage,
    onSave,
    onClose,
  }: {
    people: { name: string }[];
    canManage: boolean;
    onSave: (actorId: string, level: "view") => Promise<void>;
    onClose: () => void;
  }) => (
    <section aria-label="Sharing">
      {people.map((person) => (
        <p key={person.name}>{person.name}</p>
      ))}
      {canManage && <Button onClick={() => void onSave("bob", "view")}>Grant access</Button>}
      <Button onClick={onClose}>Close sharing</Button>
    </section>
  ),
}));
const requests = await import("@/api/interfaces/requests");
const reads = { detail: 0, people: 0, other: 0 };
const writes: object[] = [];
const response = {
  interface: {
    entityId: "selected",
    name: "Selected",
    description: "",
    level: "owner",
    version: 1,
    updatedAt: "2026-12-01T00:00:00Z",
    members: [],
    definition: { network: { hosts: [] }, spec: { root: "root", elements: {} } },
  },
};
await mock.module("@/api/interfaces/requests", () => ({
  ...requests,
  getInterface: async ({ data }: { data: { interfaceId: string } }) => {
    if (data.interfaceId === "other") reads.other++;
    else reads.detail++;
    return response;
  },
  getInterfacePeople: async () => {
    reads.people++;
    return [{ name: "Bob" }];
  },
  mutateInterfaces: async ({ data }: { data: object }) => {
    writes.push(data);
    return {};
  },
}));
const { QueryClient, QueryClientProvider, QueryObserver } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { InterfacesWorkspace } = await import("./interfaces-workspace");
const { interfaceQueryOptions, interfacesQueryOptions } =
  await import("@/queries/interfaces/options");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("revoking interface ownership removes management actions from an open view", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const key = interfaceQueryOptions("org", "selected").queryKey;
  client.setQueryData(key, response);
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <InterfacesWorkspace interfaceId="selected" query="" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(ui.queryByRole("button", { name: "Share" })).not.toBeNull();
    expect(ui.queryByRole("button", { name: "More actions" })).not.toBeNull();
    for (const level of ["edit", "view"]) {
      await act(async () => {
        client.setQueryData(key, { interface: { ...response.interface, level } });
        await settle();
      });
      expect(ui.queryByRole("button", { name: "Share" })).toBeNull();
      expect(ui.queryByRole("button", { name: "More actions" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "View access" }));
      await act(settle);
      expect(ui.queryByRole("button", { name: "Grant access" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Close sharing" }));
      await act(settle);
    }
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("people load only for open sharing and a grant refreshes only the selected interface", async () => {
  reads.detail = 0;
  reads.people = 0;
  reads.other = 0;
  writes.length = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const listKey = interfacesQueryOptions("org").queryKey;
  client.setQueryData(listKey, []);
  client.setQueryData([...interfaceQueryOptions("org", "other").queryKey], response);
  const other = new QueryObserver(client, interfaceQueryOptions("org", "other"));
  const stop = other.subscribe(() => {});
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <InterfacesWorkspace interfaceId="selected" query="" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    await act(settle);
    expect(reads).toEqual({ detail: 1, people: 0, other: 0 });
    expect(client.getQueryCache().find({ queryKey: listKey })?.getObserversCount()).toBe(0);
    fireEvent.click(ui.getByRole("button", { name: "Share" }));
    await act(settle);
    expect(ui.getByText("Bob")).toBeDefined();
    expect(reads.people).toBe(1);
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Grant access" }));
      await settle();
    });
    expect(writes).toEqual([
      expect.objectContaining({
        action: "shareInterface",
        interfaceId: "selected",
        actorEntityId: "bob",
        level: "view",
      }),
    ]);
    expect(reads).toEqual({ detail: 2, people: 1, other: 0 });
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(false);
    fireEvent.click(ui.getByRole("button", { name: "Close sharing" }));
    await act(settle);
    expect(ui.queryByRole("region", { name: "Sharing" })).toBeNull();
    expect(reads.people).toBe(1);
  } finally {
    ui.unmount();
    stop();
    client.clear();
  }
});
