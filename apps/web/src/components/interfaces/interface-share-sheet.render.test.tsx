import "@/components/test-support";
import type { AudienceChange } from "@substrate/contracts/access/audience";
import type { PermissionLevel } from "@substrate/contracts/access/levels";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { InterfaceSharePreview } from "@/api/interfaces/requests";
import { appProviders } from "@/components/test-support";
import { beforeEach, expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor } = await import("@testing-library/react");
const defaultPeople = [
  { entityId: "actor-sam", title: "Sam Rivera" },
  { entityId: "actor-pat", title: "Pat Chen" },
];
const searchRelationPeopleMock = mock(
  async (_input: { data: { query: string; limit: number } }) => defaultPeople,
);
const previewInterfaceShareMock = mock(async (): Promise<InterfaceSharePreview> => ({
  ready: true,
  missing: [],
}));
const shareInterfaceMock = mock(
  async (_input: {
    data: {
      organizationId: string;
      interfaceId: string;
      requestId: string;
      actorEntityId: string;
      level: PermissionLevel | null;
    };
  }) => ({ interfaceId: "ui-1" }),
);

const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    to,
    search,
    children,
    ...props
  }: {
    to: string;
    search?: object;
    children: ReactNode;
  }) => (
    <a href={to} data-search={search ? JSON.stringify(search) : undefined} {...props}>
      {children}
    </a>
  ),
}));

await mock.module("@/api/relation-values", () => ({
  searchRelationPeople: searchRelationPeopleMock,
  loadRelationValues: mock(async () => ({})),
  patchRelationValues: mock(async () => ({})),
}));

await mock.module("@/api/interfaces/requests", () => ({
  listInterfaces: mock(async () => ({ interfaces: [] })),
  getInterfaceSnapshot: mock(async () => ({})),
  previewInterfaceShare: previewInterfaceShareMock,
  shareInterface: shareInterfaceMock,
}));

const changeAudience = mock(async (_change: AudienceChange) => {});
await mock.module("@/queries/resource-access", () => ({
  useResourceAccess: () => ({
    query: {
      data: {
        workspaceLevel: null,
        members: [{ actorEntityId: "owner", level: "owner", isLastActiveOwner: true }],
        people: [{ entityId: "owner", name: "Morgan Lee" }],
      },
    },
    mutation: useMutation({ mutationFn: changeAudience }),
  }),
}));
const { InterfaceShareSheet } = await import("./interface-share-sheet");
const Providers = await appProviders({ scope: { organizationId: "org-1", userId: "user" } });

beforeEach(() => {
  changeAudience.mockClear();
  searchRelationPeopleMock.mockReset();
  searchRelationPeopleMock.mockResolvedValue(defaultPeople);
  previewInterfaceShareMock.mockReset();
  shareInterfaceMock.mockReset();
  shareInterfaceMock.mockResolvedValue({ interfaceId: "ui-1" });
});

function renderSheet(canManage = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <Providers>
      <QueryClientProvider client={client}>
        <InterfaceShareSheet
          canManage={canManage}
          organizationId="org-1"
          interfaceId="ui-1"
          name="Dinner service"
          onClose={() => {}}
        />
      </QueryClientProvider>
    </Providers>,
  );
  return { client, view };
}

test("a viewer can inspect interface access without loading a recipient picker", async () => {
  const { client, view } = renderSheet(false);
  try {
    expect(await view.findByText("Morgan Lee")).toBeTruthy();
    expect(view.queryByRole("combobox")).toBeNull();
    expect(searchRelationPeopleMock).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

async function pickSam(view: ReturnType<typeof render>) {
  const picker = await view.findByRole("combobox", { name: "Person" });
  fireEvent.click(picker);
  const option = await view.findByRole("option", { name: /Sam Rivera/ });
  fireEvent.click(option);
}

test("workspace sharing warns about independent sources and shows the server rejection", async () => {
  const userMessage = "Give the workspace access to required sources first.";
  changeAudience.mockRejectedValueOnce(
    new ApiError("FORBIDDEN", "Source restricted", 403, { userMessage }),
  );
  const { client, view } = renderSheet();
  try {
    fireEvent.click(await view.findByRole("combobox", { name: "General access" }));
    fireEvent.click(await view.findByRole("option", { name: "Workspace can edit" }));
    expect(await view.findByText(/Source table permissions stay unchanged/)).toBeTruthy();
    expect(changeAudience).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Allow workspace editing" }));
    expect((await view.findByRole("alert")).textContent).toContain(userMessage);
    expect(changeAudience.mock.calls[0]?.[0]).toEqual({
      workspaceLevel: "edit",
      expectedWorkspaceLevel: null,
    });
    expect(shareInterfaceMock).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("missing required source blocks sharing, shows whole-table scope warning, and never silently grants", async () => {
  previewInterfaceShareMock.mockResolvedValue({
    ready: false,
    missing: [
      { tableId: "table-res", name: "Reservations", optional: false, canGrant: true },
      { tableId: null, name: null, optional: true, canGrant: false },
    ],
  });
  const { client, view } = renderSheet();
  try {
    await pickSam(view);
    expect(
      await view.findByText(/cannot open this interface until required data sources/i),
    ).toBeTruthy();
    expect(view.getByText("Reservations")).toBeTruthy();
    expect(view.getByText("Unavailable data source")).toBeTruthy();
    expect(
      view.getByText(
        /exposes the entire table, including rows and columns outside this interface/i,
      ),
    ).toBeTruthy();
    const openTableLinks = view.getAllByRole("link", { name: /Open table/i });
    expect(openTableLinks).toHaveLength(1);
    expect(JSON.parse(openTableLinks[0]!.getAttribute("data-search")!)).toEqual({
      workspaceId: "org-1",
      tableId: "table-res",
    });
    const submit = view.getByRole("button", { name: "Share interface" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    expect(shareInterfaceMock).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("missing optional source warns of limited view and requires explicit confirmation before sharing", async () => {
  previewInterfaceShareMock.mockResolvedValue({
    ready: true,
    missing: [{ tableId: "table-vip", name: "VIP notes", optional: true, canGrant: true }],
  });
  const { client, view } = renderSheet();
  try {
    await pickSam(view);
    const submit = await view.findByRole("button", { name: "Share limited view" });
    expect(submit.hasAttribute("disabled")).toBe(false);
    expect(view.getByText(/will see a limited view/i)).toBeTruthy();
    fireEvent.click(submit);
    const dialog = await view.findByRole("dialog", { name: "Share Dinner service?" });
    expect(dialog.textContent).toContain("No source table access is granted.");
    expect(shareInterfaceMock).not.toHaveBeenCalled();
    fireEvent.click(view.getAllByRole("button", { name: "Share limited view" }).at(-1)!);
    await waitFor(() => expect(shareInterfaceMock).toHaveBeenCalledTimes(1));
    expect(shareInterfaceMock.mock.calls[0]?.[0]).toMatchObject({
      data: {
        organizationId: "org-1",
        interfaceId: "ui-1",
        actorEntityId: "actor-sam",
        level: "view",
      },
    });
  } finally {
    view.unmount();
    client.clear();
  }
});

test("non-owner sees owner access required and cannot submit", async () => {
  previewInterfaceShareMock.mockRejectedValue(new ApiError("FORBIDDEN", "Owner required", 403));
  const { client, view } = renderSheet();
  try {
    await pickSam(view);
    expect(await view.findByText("Owner access required")).toBeTruthy();
    const submit = view.getByRole("button", { name: "Share interface" });
    expect(submit.hasAttribute("disabled")).toBe(true);
  } finally {
    view.unmount();
    client.clear();
  }
});

test.each(["view", "remove"] as const)(
  "search finds a recipient beyond the first 50 and preserves them for confirmed %s access",
  async (action) => {
    const people = Array.from({ length: 51 }, (_, index) => ({
      entityId: `actor-${index}`,
      title: index === 50 ? "Zara Later" : `Person ${index}`,
    }));
    searchRelationPeopleMock.mockImplementation(async ({ data }) =>
      people
        .filter((person) => person.title.toLowerCase().includes(data.query.toLowerCase()))
        .slice(0, data.limit),
    );
    previewInterfaceShareMock.mockResolvedValue({ ready: true, missing: [] });
    const { client, view } = renderSheet();
    try {
      fireEvent.click(await view.findByRole("combobox", { name: "Person" }));
      expect(view.queryByRole("option", { name: /Zara Later/ })).toBeNull();
      fireEvent.change(view.getByRole("combobox", { name: "Search people" }), {
        target: { value: "Zara" },
      });
      await waitFor(() =>
        expect(searchRelationPeopleMock.mock.calls.map(([input]) => input.data.query)).toContain(
          "Zara",
        ),
      );
      fireEvent.click(await view.findByRole("option", { name: /Zara Later/ }));
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Share interface" }).hasAttribute("disabled")).toBe(
          false,
        ),
      );
      expect(view.getByRole("combobox", { name: "Person" }).textContent).toContain("Zara Later");
      if (action === "remove") {
        fireEvent.click(view.getByRole("combobox", { name: "Access" }));
        fireEvent.click(await view.findByRole("option", { name: "Remove direct access" }));
      }
      const submitLabel = action === "remove" ? "Remove access" : "Share interface";
      fireEvent.click(view.getByRole("button", { name: submitLabel }));
      await view.findByRole("dialog", {
        name: action === "remove" ? "Remove direct access?" : "Share Dinner service?",
      });
      fireEvent.click(view.getAllByRole("button", { name: submitLabel }).at(-1)!);
      await waitFor(() => expect(shareInterfaceMock).toHaveBeenCalledTimes(1));
      expect(shareInterfaceMock.mock.calls[0]?.[0].data).toMatchObject({
        actorEntityId: "actor-50",
        level: action === "remove" ? null : "view",
      });
    } finally {
      view.unmount();
      client.clear();
    }
  },
);

test("recipient search failure is visible and retry restores selectable results", async () => {
  searchRelationPeopleMock.mockImplementation(async ({ data }) => {
    if (data.query) throw new Error("Search unavailable");
    return defaultPeople;
  });
  const { client, view } = renderSheet();
  try {
    fireEvent.click(await view.findByRole("combobox", { name: "Person" }));
    fireEvent.change(view.getByRole("combobox", { name: "Search people" }), {
      target: { value: "Sam" },
    });
    expect(await view.findByText("Couldn’t search workspace people")).toBeTruthy();
    expect(view.queryByRole("option", { name: /Sam Rivera/ })).toBeNull();
    searchRelationPeopleMock.mockResolvedValue([defaultPeople[0]!]);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(await view.findByRole("option", { name: /Sam Rivera/ })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});
