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
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ userId: "viewer", organizationId: "org" }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    children,
    to,
    params: _params,
    search: _search,
    preload: _preload,
    ...props
  }: ComponentProps<"a"> & {
    to: string;
    params?: unknown;
    search?: unknown;
    preload?: unknown;
    children: ReactNode;
  }) => (
    <a {...props} href={to}>
      {children}
    </a>
  ),
}));
const { RecordSidebarGroups } = await import("./record-sidebar-groups");
const { useRecordGroupDialog } = await import("./use-record-group-dialog");
const { useMinWidth } = await import("@/hooks/media/use-media-query");
const { preferences } = await import("@/lib/device-preferences");
const Providers = await appProviders();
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
  const desktop = useMinWidth("md");
  return (
    <Providers>
      {!desktop && dialog.mobileAction}
      <RecordSidebarGroups dialog={dialog} entityType="project" items={items} {...props} />
    </Providers>
  );
}

test("an empty sidebar can create a group and retains its draft after a failed save", async () => {
  sections = [{ id: null, name: "Ungrouped", itemIds: [] }];
  create.mockRejectedValueOnce(new Error("Save failed"));
  const view = render(<Sidebar items={[]} />);
  fireEvent.click(view.getByRole("button", { name: "New group" }));
  const input = view.getByRole("textbox", { name: "Group name" });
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
