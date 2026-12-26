import type { ComponentProps, ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { beforeEach, expect, mock, test } from "bun:test";

const { act, fireEvent, render, within } = await import("@testing-library/react");
let sections: ReturnType<typeof import("@/queries/record-sidebar").useRecordSidebar>["sections"] =
  [];
const place = mock(() => {});
const reorder = mock(() => {});
const create = mock(async (_name: string, _entityId?: string) => {});
const rename = mock(async (_id: string, _name: string) => {});
const remove = mock(async (_id: string) => {});
await mock.module("@/queries/record-sidebar", () => ({
  useRecordSidebar: () => ({
    sections,
    place,
    reorder,
    create,
    rename,
    remove,
    error: null,
    pending: false,
  }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    children,
    to,
    params: _params,
    search,
    preload: _preload,
    ...props
  }: ComponentProps<"a"> & {
    to: string;
    params?: unknown;
    search?: unknown;
    preload?: unknown;
    children: ReactNode;
  }) => (
    <a {...props} href={to} data-search={JSON.stringify(search)}>
      {children}
    </a>
  ),
}));
const { RecordSidebarGroups } = await import("./record-sidebar-groups");
const { useRecordGroupDialog } = await import("./use-record-group-dialog");
const { preferences } = await import("@/lib/device-preferences");
const Providers = await appProviders({ scope: { userId: "viewer", organizationId: "org" } });
const items = ["Alpha", "Beta", "Gamma"].map((name) => ({
  id: name.toLowerCase(),
  name,
  icon: null,
  link: { to: "/" as const },
}));

beforeEach(() => {
  sections = [
    { id: "work", name: "Work", itemIds: ["alpha", "beta", "gamma"] },
    { id: "other", name: "Other", itemIds: [] },
    { id: null, name: "Ungrouped", itemIds: [] },
  ];
  place.mockClear();
  reorder.mockClear();
  create.mockReset();
  rename.mockClear();
  remove.mockClear();
  preferences
    .recordSidebarSections({ userId: "viewer", organizationId: "org", entityType: "project" })
    .write({});
});

function Sidebar(props: Partial<ComponentProps<typeof RecordSidebarGroups>>) {
  const dialog = useRecordGroupDialog();
  return (
    <Providers>
      {dialog.headerAction}
      <RecordSidebarGroups dialog={dialog} entityType="project" items={items} {...props} />
    </Providers>
  );
}

test("an empty sidebar can create a group and retains its draft after a failed save", async () => {
  sections = [{ id: null, name: "Ungrouped", itemIds: [] }];
  create.mockRejectedValueOnce(new Error("Save failed"));
  const view = render(<Sidebar items={[]} />);
  expect(view.queryByRole("region", { name: "Ungrouped" })).toBeNull();
  expect(view.queryByText("Drag records here")).toBeNull();
  fireEvent.keyDown(view.getByRole("button", { name: "Sidebar options" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "New group…" }));
  const input = await view.findByRole("textbox", { name: "Group name" });
  await act(async () => fireEvent.change(input, { target: { value: "Launch" } }));
  expect(view.getByRole("button", { name: "Create group" }).hasAttribute("disabled")).toBe(false);
  await act(async () =>
    fireEvent.submit(view.getByRole("button", { name: "Create group" }).closest("form")!),
  );
  expect(create).toHaveBeenCalledWith("Launch", undefined);
  expect(input).toBeInstanceOf(HTMLInputElement);
  if (!(input instanceof HTMLInputElement)) throw new Error("Expected a name input");
  expect(input.value).toBe("Launch");
  expect(view.getByRole("alert")).toBeDefined();
  view.unmount();
});

test("records stay visible without a group header or an old collapsed preference before grouping", () => {
  sections = [{ id: null, name: "Ungrouped", itemIds: ["alpha", "beta"] }];
  preferences
    .recordSidebarSections({ userId: "viewer", organizationId: "org", entityType: "project" })
    .write({ ungrouped: true });
  const view = render(<Sidebar selectedId="beta" />);
  expect(view.queryByRole("region", { name: "Ungrouped" })).toBeNull();
  expect(view.getByRole("link", { name: "Alpha" })).toBeDefined();
  expect(view.getByRole("link", { name: "Beta" }).getAttribute("aria-current")).toBe("page");
  expect(view.queryByRole("button", { name: "New group" })).toBeNull();
  view.unmount();
});

test("empty Ungrouped is hidden while named groups remain available", () => {
  const view = render(<Sidebar />);
  expect(view.queryByRole("region", { name: "Ungrouped" })).toBeNull();
  expect(view.getByRole("region", { name: "Other" })).toBeDefined();
  expect(view.getByRole("button", { name: "Options for Other" })).toBeDefined();
  view.unmount();
});

test("Ungrouped appears only when named groups and unfiled records coexist", () => {
  sections = [
    { id: "work", name: "Work", itemIds: ["alpha"] },
    { id: null, name: "Ungrouped", itemIds: ["beta"] },
  ];
  const view = render(<Sidebar />);
  expect(
    within(view.getByRole("region", { name: "Ungrouped" })).getByRole("link", { name: "Beta" }),
  ).toBeDefined();
  expect(
    within(view.getByRole("region", { name: "Work" })).getByRole("link", { name: "Alpha" }),
  ).toBeDefined();
  view.unmount();
});

test("folding keeps the selected record reachable and persists only on this device", () => {
  const view = render(<Sidebar selectedId="beta" />);
  fireEvent.click(
    within(view.getByRole("region", { name: "Work" })).getByRole("button", { name: "Work" }),
  );
  expect(view.queryByRole("link", { name: "Alpha" })).toBeNull();
  expect(view.getByRole("link", { name: "Beta" }).getAttribute("aria-current")).toBe("page");
  expect(place).not.toHaveBeenCalled();
  view.unmount();
  const reopened = render(<Sidebar selectedId="beta" />);
  expect(reopened.queryByRole("link", { name: "Alpha" })).toBeNull();
  expect(reopened.getByRole("link", { name: "Beta" })).toBeDefined();
  reopened.unmount();
});

test("filtered row moves use the full group order instead of the visible search order", async () => {
  const view = render(<Sidebar search="Gamma" />);
  fireEvent.keyDown(view.getByRole("button", { name: "More options for Gamma" }), { key: "Enter" });
  await act(async () => {});
  fireEvent.click(view.getByRole("menuitem", { name: "Move up" }));
  expect(place).toHaveBeenCalledWith("gamma", "work", "alpha");
  view.unmount();
});

test("group menu reorder leaves Ungrouped last and delete failures keep confirmation open", async () => {
  remove.mockRejectedValueOnce(new Error("Cannot delete"));
  const view = render(<Sidebar />);
  fireEvent.keyDown(view.getByRole("button", { name: "Options for Work" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "Move down" }));
  expect(reorder).toHaveBeenCalledWith(["other", "work"]);
  fireEvent.keyDown(view.getByRole("button", { name: "Options for Work" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "Delete group…" }));
  const confirm = await view.findByRole("button", { name: "Delete group" });
  await act(async () => fireEvent.click(confirm));
  expect(remove).toHaveBeenCalledWith("work");
  expect(view.getByRole("dialog", { name: "Delete “Work”?" })).toBeDefined();
  expect(view.getByRole("alert")).toBeDefined();
  view.unmount();
});

test("moving to a new group passes the record identity and rename saves the existing group", async () => {
  const view = render(<Sidebar />);
  fireEvent.keyDown(view.getByRole("button", { name: "More options for Alpha" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "Move to new group…" }));
  const newName = await view.findByRole("textbox", { name: "Group name" });
  await act(async () => fireEvent.change(newName, { target: { value: "Launch" } }));
  await act(async () =>
    fireEvent.submit(view.getByRole("button", { name: "Create group" }).closest("form")!),
  );
  expect(create).toHaveBeenCalledWith("Launch", "alpha");
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(view.getByRole("button", { name: "Options for Work" }), { key: "Enter" });
  fireEvent.click(await view.findByRole("menuitem", { name: "Rename group…" }));
  const existingName = await view.findByRole("textbox", { name: "Group name" });
  expect(existingName).toHaveProperty("value", "Work");
  await act(async () => fireEvent.change(existingName, { target: { value: "Personal" } }));
  await act(async () =>
    fireEvent.submit(view.getByRole("button", { name: "Save" }).closest("form")!),
  );
  expect(rename).toHaveBeenCalledWith("work", "Personal");
  expect(view.queryByRole("dialog")).toBeNull();
  view.unmount();
});

test("selected record views expand by default and only the active child is marked current", () => {
  const nested = items.map((item) =>
    item.id === "alpha"
      ? {
          ...item,
          children: [
            {
              id: "open",
              name: "Open work",
              icon: null,
              link: {
                to: "/tables" as const,
                search: { workspaceId: "org", tableId: "alpha", viewId: "open" },
              },
            },
            {
              id: "done",
              name: "Done work",
              icon: null,
              link: {
                to: "/tables" as const,
                search: { workspaceId: "org", tableId: "alpha", viewId: "done" },
              },
            },
          ],
        }
      : item,
  );
  const tree = (child?: string) => (
    <Sidebar items={nested} selectedId="alpha" selectedChildId={child} />
  );
  const view = render(tree("open"));
  try {
    expect(view.getByRole("link", { name: "Open work" }).getAttribute("aria-current")).toBe("page");
    expect(view.getByRole("link", { name: "Alpha" }).getAttribute("aria-current")).toBeNull();
    expect(view.getByRole("link", { name: "Done work" }).getAttribute("aria-current")).toBeNull();
    expect(
      JSON.parse(view.getByRole("link", { name: "Open work" }).getAttribute("data-search")!),
    ).toEqual({
      workspaceId: "org",
      tableId: "alpha",
      viewId: "open",
    });
    fireEvent.click(view.getByRole("button", { name: "Collapse Alpha views" }));
    expect(view.queryByRole("link", { name: "Open work" })).toBeNull();
    expect(view.getByRole("link", { name: "Alpha" })).toBeDefined();
    view.rerender(tree("done"));
    expect(view.getByRole("link", { name: "Done work" }).getAttribute("aria-current")).toBe("page");
    expect(
      view.getByRole("button", { name: "Collapse Alpha views" }).getAttribute("aria-expanded"),
    ).toBe("true");
    view.rerender(tree());
    expect(view.getByRole("link", { name: "Alpha" }).getAttribute("aria-current")).toBe("page");
    expect(view.getByRole("link", { name: "Done work" }).getAttribute("aria-current")).toBeNull();
    expect(place).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});

test("unselected record views start collapsed and expanding them does not open the record", () => {
  const onSelect = mock((_id: string) => {});
  const nested = items.map((item) => ({
    ...item,
    children: [
      {
        id: `${item.id}-view`,
        name: `${item.name} saved view`,
        icon: null,
        link: { to: "/" as const },
      },
    ],
  }));
  const view = render(<Sidebar items={nested} selectedId="beta" onSelect={onSelect} />);
  try {
    expect(view.queryByRole("link", { name: "Alpha saved view" })).toBeNull();
    expect(view.getByRole("link", { name: "Beta saved view" })).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "Expand Alpha views" }));
    expect(view.getByRole("link", { name: "Alpha saved view" })).toBeDefined();
    expect(onSelect).not.toHaveBeenCalled();
    expect(place).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
