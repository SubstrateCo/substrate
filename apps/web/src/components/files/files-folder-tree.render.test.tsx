import "@/components/test-support";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

function folder(
  entityId: string,
  name: string,
  path: { entityId: string; name: string }[] = [],
): LibraryRecord {
  return {
    entityId,
    name,
    path,
    entityType: "file_folder",
    hasChildFolders: entityId !== "notes",
    parentFolderId: path.at(-1)?.entityId ?? null,
    accessEntityId: entityId,
    level: "edit",
    archived: false,
    contentType: null,
    size: null,
    file: null,
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-10T09:00:00.000Z",
  };
}
const projects = folder("projects", "Projects");
const research = folder("research", "Research", [projects]);
const notes = folder("notes", "Notes", [projects, research]);
const requested: (string | null | undefined)[] = [];
const api = { ...(await import("@/api/files/library")) };
await mock.module("@/api/files/library", () => ({
  ...api,
  listFileRecords: async (_organizationId: string, input: { parentFolderId?: string | null }) => {
    requested.push(input.parentFolderId);
    const children = new Map<string | null, LibraryRecord[]>([
      [null, [projects]],
      ["projects", [research]],
      ["research", [notes]],
    ]);
    return {
      items: children.get(input.parentFolderId ?? null) ?? [],
      nextCursor: undefined,
    };
  },
}));
const { FilesFolderTree } = await import("./files-folder-tree");
const { TooltipProvider } = await import("@/components/ui/tooltip");

afterEach(cleanup);

function fixture(initialEntry = "/files?workspaceId=org&view=shared") {
  requested.length = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/files",
    component: function Tree() {
      const search = useSearch({ strict: false });
      const current = [projects, research, notes].find(
        (entry) => entry.entityId === search.folderId,
      );
      return <FilesFolderTree organizationId="org" view="shared" folder={current} />;
    },
  });
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const router = createRouter({ routeTree: root.addChildren([route]), history });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { view, client, router };
}

test("folder branches load on expansion and retain nested expansion after navigation and collapse", async () => {
  const { view, client, router } = fixture();
  try {
    await view.findByRole("link", { name: "Projects" });
    expect(requested).toEqual([null]);
    fireEvent.click(view.getByRole("button", { name: "Expand Projects" }));
    await view.findByRole("link", { name: "Research" });
    expect(requested).toEqual([null, "projects"]);
    fireEvent.click(view.getByRole("button", { name: "Expand Research" }));
    const target = await view.findByRole("link", { name: "Notes" });
    await act(async () => fireEvent.click(target));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        workspaceId: "org",
        view: "shared",
        folderId: "notes",
      }),
    );
    expect(view.getByRole("link", { name: "Notes" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(view.getByRole("button", { name: "Collapse Projects" }));
    expect(view.queryByRole("link", { name: "Notes" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Expand Projects" }));
    await view.findByRole("link", { name: "Notes" });
    expect(requested).toEqual([null, "projects", "research"]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("direct folder navigation reveals its ancestors without fetching the selected folder's children", async () => {
  const { view, client } = fixture("/files?workspaceId=org&view=shared&folderId=notes");
  try {
    const current = await view.findByRole("link", { name: "Notes" });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(view.getByRole("button", { name: "Collapse Projects" })).toBeDefined();
    expect(view.getByRole("button", { name: "Collapse Research" })).toBeDefined();
    expect(requested).toEqual([null, "projects", "research"]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("leaf folders stay navigable without an expand control or empty branch", async () => {
  const { view, client } = fixture("/files?workspaceId=org&view=shared&folderId=notes");
  try {
    await view.findByRole("link", { name: "Notes" });
    expect(view.queryByRole("button", { name: "Expand Notes" })).toBeNull();
    expect(view.queryByRole("button", { name: "Collapse Notes" })).toBeNull();
    expect(view.queryByText("No folders")).toBeNull();
    expect(requested).not.toContain("notes");
  } finally {
    view.unmount();
    client.clear();
  }
});
