import "@/components/test-support";
import type { PermissionLevel } from "@substrate/contracts/access/levels";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { InterfaceSharePreview } from "@/api/interfaces/requests";
import { appProviders } from "@/components/test-support";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, mock, test } from "bun:test";

const searchRelationPeopleMock = mock(async () => [
  { entityId: "actor-sam", title: "Sam Rivera" },
  { entityId: "actor-pat", title: "Pat Chen" },
]);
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

const { InterfaceShareSheet } = await import("./interface-share-sheet");
const Providers = await appProviders();

beforeEach(() => {
  searchRelationPeopleMock.mockClear();
  previewInterfaceShareMock.mockReset();
  shareInterfaceMock.mockReset();
  shareInterfaceMock.mockResolvedValue({ interfaceId: "ui-1" });
});

function renderSheet() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <Providers>
      <QueryClientProvider client={client}>
        <InterfaceShareSheet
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

async function pickSam(view: ReturnType<typeof render>) {
  const picker = await view.findByRole("combobox", { name: "Person" });
  fireEvent.click(picker);
  const option = await view.findByRole("option", { name: /Sam Rivera/ });
  fireEvent.click(option);
}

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
