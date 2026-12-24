import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";
import type { ObjectKey, RelationValues } from "@substrate/contracts/objects/relations";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor, act } = await import("@testing-library/react");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { AppsContext } = await import("@/components/workspace/apps/organization-apps-context");
const existing = { entityId: "old", entityType: "task", title: "Planning" } as const;
const source = { organizationId: "org", objectKey: "project", entityId: "source" } as const;
const version = { expectedVersion: 2, expectedSchemaVersion: 3 };
const data: RelationValues = {
  version: 2,
  schemaVersion: 3,
  fields: [
    { id: "work", type: "record", name: "Work", targetObjectKey: "task", multiple: true },
    { id: "lead", type: "record", name: "Lead", targetObjectKey: "task", multiple: false },
    { id: "reviewers", type: "actor", name: "Reviewers", multiple: true },
    { id: "editor", type: "actor", name: "Editor", multiple: false },
    {
      id: "lookup",
      type: "lookup",
      name: "Results",
      referenceFieldId: "work",
      targetFieldId: "priority",
    },
  ],
  values: {
    work: [existing, existing],
    lead: [{ ...existing, title: "Draft" }],
    reviewers: [{ entityId: "bob", entityType: "actor", title: "Bob" }],
    lookup: { type: "lookup", values: [0, null, false, "", "Same", "Same"] },
  },
};
const load = mock(async () => data);
const patch = mock(async () => data);
const people = mock(async () => [
  { entityId: "alice", title: "Alice" },
  { entityId: "alice", title: "Alice" },
]);
const search = mock(async () => [
  { id: "new", kind: "task", title: "Launch" },
  { id: "other", kind: "company", title: "Wrong kind" },
]);
await mock.module("@/api/context/search", () => ({ searchContext: search }));
await mock.module("@/api/relation-values", () => ({
  loadRelationValues: load,
  patchRelationValues: patch,
  searchRelationPeople: people,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/components/links/intent-link", () => ({
  IntentLink: ({ children, intent }: { children: ReactNode; intent: { id: string } }) => (
    <a href={`#${intent.id}`}>{children}</a>
  ),
}));
const { RecordFieldValues } = await import("./record-field-values");
const { queryKeys } = await import("@/queries/keys");
const { domainTargets, invalidateTargets } = await import("@/queries/targets");
const apps = {
  ready: true,
  enabled: () => true,
  entityEnabled: () => true,
  error: null,
  retry: mock(),
};
function mount(canEdit = true, objectKey: ObjectKey = "project") {
  for (const fn of [load, patch, people, search]) fn.mockClear();
  const client = new QueryClient();
  const tree = (entityId: string) => (
    <QueryClientProvider client={client}>
      <AppsContext.Provider value={apps}>
        <TooltipProvider>
          <RecordFieldValues objectKey={objectKey} entityId={entityId} canEdit={canEdit} />
        </TooltipProvider>
      </AppsContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree("source"));
  return {
    switchTo: (entityId: string) => view.rerender(tree(entityId)),
    view,
    client,
    close: () => {
      view.unmount();
      client.clear();
    },
  };
}

test("relation picker: switching sources drops the pending search and the previous selection", async () => {
  const { view, switchTo, close } = mount();
  try {
    fireEvent.click(await view.findByRole("combobox", { name: "Add Work" }));
    const stale = await view.findByText("Launch");
    fireEvent.change(view.getByPlaceholderText("Search Work"), {
      target: { value: "private query" },
    });
    const next = {
      ...data,
      version: 4,
      values: { work: [{ ...existing, entityId: "current", title: "Current" }] },
    };
    load.mockResolvedValueOnce(next);
    switchTo("second");
    await view.findByText("Current");
    expect(view.queryByPlaceholderText("Search Work")).toBeNull();
    expect(view.queryByText("Planning")).toBeNull();
    fireEvent.click(stale);
    expect(patch).not.toHaveBeenCalled();
    search.mockResolvedValueOnce([{ id: "fresh", kind: "task", title: "Fresh" }]);
    fireEvent.click(view.getByRole("combobox", { name: "Add Work" }));
    expect(view.getByDisplayValue("")).toBe(view.getByPlaceholderText("Search Work"));
    fireEvent.click(await view.findByText("Fresh"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith({
        data: {
          ...source,
          entityId: "second",
          ...version,
          expectedVersion: 4,
          expectedValues: { work: ["current"] },
          set: { work: ["current", "fresh"] },
        },
      }),
    );
    expect(search).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ query: "" }) }),
    );
  } finally {
    close();
  }
});

test("relation picker: loss of a reviewed member cancels selection without resending their ID", async () => {
  const { view, client, close } = mount();
  try {
    fireEvent.click(await view.findByRole("combobox", { name: "Add Reviewers" }));
    const stale = await view.findByText("Alice");
    await act(async () => {
      client.setQueriesData(
        { queryKey: queryKeys.related("org", "source") },
        { ...data, values: {} },
      );
    });
    await waitFor(() => expect(view.queryByText("Bob")).toBeNull());
    expect(view.queryByText("Alice")).toBeNull();
    fireEvent.click(stale);
    expect(patch).not.toHaveBeenCalled();
  } finally {
    close();
  }
});

test("relation picker: newly visible IDs do not become reviewed during an edit", async () => {
  const { view, client, close } = mount();
  try {
    fireEvent.click(await view.findByRole("combobox", { name: "Add Work" }));
    await view.findByText("Launch");
    const expanded = {
      ...data,
      values: {
        ...data.values,
        work: [existing, { ...existing, entityId: "another", title: "Just shared" }],
      },
    };
    await act(async () => {
      client.setQueriesData({ queryKey: queryKeys.related("org", "source") }, expanded);
    });
    await view.findByText("Just shared");
    patch.mockRejectedValueOnce(new ApiError("CONFLICT", "Stale", 409));
    load.mockResolvedValueOnce(expanded);
    fireEvent.click(view.getByText("Launch"));
    await view.findByRole("alert");
    expect(patch).toHaveBeenCalledWith({
      data: {
        ...source,
        ...version,
        expectedValues: { work: ["old"] },
        set: { work: ["old", "new"] },
      },
    });
    expect(patch).toHaveBeenCalledTimes(1);
  } finally {
    close();
  }
});

for (const [name, fieldId, selected] of [
  ["Add Work", "work", ["old", "new"]],
  ["Change Lead", "lead", ["new"]],
] as const)
  test(`relation picker: ${name} sends only that field and the current versions`, async () => {
    const { view, close } = mount();
    try {
      fireEvent.click(await view.findByRole("combobox", { name }));
      const option = await view.findByText("Launch");
      expect(view.queryByText("Wrong kind")).toBeNull();
      expect(search).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { organizationId: "org", kind: "task", query: "", limit: 30 },
        }),
      );
      fireEvent.click(option);
      await waitFor(() =>
        expect(patch).toHaveBeenCalledWith({
          data: {
            ...source,
            ...version,
            expectedValues: { [fieldId]: ["old"] },
            set: { [fieldId]: selected },
          },
        }),
      );
    } finally {
      close();
    }
  });

for (const [name, fieldId, ids] of [
  ["Add Reviewers", "reviewers", ["bob", "alice"]],
  ["Add Editor", "editor", ["alice"]],
] as const)
  test(`relation picker: ${name} selects unique member IDs without changing access or assignment`, async () => {
    const { view, close } = mount();
    try {
      fireEvent.click(await view.findByRole("combobox", { name }));
      fireEvent.click(await view.findByText("Alice"));
      await waitFor(() =>
        expect(patch).toHaveBeenCalledWith({
          data: {
            ...source,
            ...version,
            expectedValues: { [fieldId]: fieldId === "editor" ? [] : ["bob"] },
            set: { [fieldId]: ids },
          },
        }),
      );
      expect(search).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

test("relation picker: People search failure preserves selections and revoked reads hide cached data", async () => {
  const { view, client, close } = mount();
  try {
    people.mockRejectedValueOnce(new ApiError("FORBIDDEN", "Private name", 403));
    fireEvent.click(await view.findByRole("combobox", { name: "Add Reviewers" }));
    expect(await view.findByText("Search unavailable.")).toBeTruthy();
    expect(people).toHaveBeenCalledWith(
      expect.objectContaining({ data: { organizationId: "org", query: "", limit: 30 } }),
    );
    expect(view.getByText("Bob")).toBeTruthy();
    expect(view.queryByText("Private name")).toBeNull();
    load.mockRejectedValueOnce(new ApiError("FORBIDDEN", "Denied", 403));
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.related("org", "source") });
    });
    await waitFor(() => expect(view.queryByText("Bob")).toBeNull());
    expect(view.queryByRole("link")).toBeNull();
    expect(view.queryByText("Results")).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  } finally {
    close();
  }
});

test("relation picker: replacement refreshes the task version and both backlink targets only", async () => {
  const { view, client, close } = mount(true, "task");
  const task = queryKeys.task("org", "source");
  client.setQueryData(task, { extensions: { version: 2 } });
  const related = (id: string) => [...queryKeys.related("org", id), "links"];
  for (const id of ["old", "new", "unrelated"]) client.setQueryData(related(id), []);
  try {
    const updated = {
      ...data,
      version: 3,
      values: { ...data.values, lead: [{ ...existing, entityId: "new", title: "Launch" }] },
    };
    fireEvent.click(await view.findByRole("combobox", { name: "Change Lead" }));
    patch.mockResolvedValueOnce(updated);
    load.mockResolvedValueOnce(updated);
    fireEvent.click(await view.findByText("Launch"));
    expect(await view.findByRole("link", { name: "Launch" })).toBeTruthy();
    expect(view.queryByText("Draft")).toBeNull();
    expect(client.getQueryState(task)?.isInvalidated).toBe(true);
    expect(client.getQueryState(related("old"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(related("new"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(related("unrelated"))?.isInvalidated).toBe(false);
  } finally {
    close();
  }
});

test("relation picker: a failed search never clears a field and an explicit last removal uses clear", async () => {
  const { view, close } = mount();
  try {
    search.mockRejectedValueOnce(new ApiError("FORBIDDEN", "Denied", 403));
    fireEvent.click(await view.findByRole("combobox", { name: "Add Work" }));
    expect(await view.findByText("Search unavailable.")).toBeTruthy();
    expect(patch).not.toHaveBeenCalled();
    fireEvent.keyDown(view.getByLabelText("Search Work"), { key: "Escape" });
    patch.mockRejectedValueOnce(new ApiError("CONFLICT", "Private detail", 409));
    fireEvent.click(view.getByRole("button", { name: "Remove Planning from Work" }));
    expect((await view.findByRole("alert")).textContent).toContain("Review");
    expect(patch).toHaveBeenCalledWith({
      data: { ...source, ...version, expectedValues: { work: ["old"] }, clear: ["work"] },
    });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    close();
  }
});

test("relation picker: one detail read renders ordered lookup values and links without per-field requests", async () => {
  const { view, client, close } = mount(false);
  try {
    expect((await view.findByRole("link", { name: "Planning" })).getAttribute("href")).toBe("#old");
    expect(view.getByText("Results").nextElementSibling?.textContent).toBe(
      "0Not setfalseNot setSameSame",
    );
    expect(view.queryByRole("button")).toBeNull();
    expect(view.queryByRole("combobox")).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    expect(people).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    load.mockResolvedValueOnce({ ...data, values: { lookup: { type: "lookup", values: [] } } });
    await act(async () => {
      await invalidateTargets(
        client,
        domainTargets("tasks", "org", undefined, undefined, {
          projectId: "project",
          taskIds: ["old"],
        }),
      );
    });
    await waitFor(() => expect(view.queryByText("Planning")).toBeNull());
    expect((await view.findByText("Results")).nextElementSibling?.textContent).toBe("Not set");
    expect(view.queryByRole("link")).toBeNull();
    expect(view.queryByText("Bob")).toBeNull();
  } finally {
    close();
  }
});
