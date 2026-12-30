import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TooltipProvider } from "@/components/ui/tooltip";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const save = mock(async () => {});
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
await mock.module("@/queries/resource-access", () => ({
  useResourceAccess: () => ({
    query: { data: { workspaceLevel: "edit" } },
    mutation: { mutateAsync: save, reset: () => {} },
  }),
}));
const { ShareAccessSheet } = await import("./share-access-sheet");

test("a disabled co-owner does not unlock removal of the last active owner", () => {
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <ShareAccessSheet
        entityId="launch"
        name="Launch"
        recordType="project"
        description="Share"
        effect={() => ""}
        people={[{ entityId: "alice", name: "Alice", email: "alice@example.com" }]}
        members={[
          { actorEntityId: "alice", level: "owner", isLastActiveOwner: true },
          { actorEntityId: "bob", level: "owner", isLastActiveOwner: false },
        ]}
        pending={false}
        onClose={() => {}}
        onSave={async () => {}}
      />
    </QueryClientProvider>,
  );
  try {
    expect(ui.getByText("Only owner")).toBeTruthy();
    expect(ui.queryByLabelText("Alice permission")).toBeNull();
    expect(ui.queryByLabelText("Remove Alice’s access")).toBeNull();
    expect(ui.getByText(/Add another owner before/)).toBeTruthy();
  } finally {
    ui.unmount();
    client.clear();
  }
});

test.each(["file", "file_folder", "table", "project"] as const)(
  "new %s grants offer only applicable levels",
  async (recordType) => {
    const client = new QueryClient();
    const ui = render(
      <QueryClientProvider client={client}>
        <ShareAccessSheet
          entityId="launch"
          name="Launch"
          recordType={recordType}
          description="Share"
          effect={() => ""}
          people={[]}
          members={[]}
          pending={false}
          onClose={() => {}}
          onSave={async () => {}}
        />
      </QueryClientProvider>,
    );
    try {
      fireEvent.click(ui.getByRole("combobox", { name: "Access" }));
      const choices = within(await ui.findByRole("listbox")).getAllByRole("option");
      expect(choices.map((choice) => choice.textContent)).toEqual(
        recordType === "project" || recordType === "table"
          ? ["Viewer", "Commenter", "Editor", "Owner"]
          : ["Viewer", "Editor", "Owner"],
      );
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);

test.each(["file", "file_folder", "table", "project"] as const)(
  "existing %s grants show their current level but offer only supported changes",
  async (recordType) => {
    const client = new QueryClient();
    const ui = render(
      <QueryClientProvider client={client}>
        <ShareAccessSheet
          entityId="launch"
          name="Launch"
          recordType={recordType}
          description="Share"
          effect={() => ""}
          people={[{ entityId: "alice", name: "Alice", email: "alice@example.com" }]}
          members={[{ actorEntityId: "alice", level: "comment", isLastActiveOwner: false }]}
          pending={false}
          onClose={() => {}}
          onSave={async () => {}}
        />
      </QueryClientProvider>,
      { wrapper: TooltipProvider },
    );
    try {
      const permission = ui.getByLabelText("Alice permission");
      expect(permission.textContent).toContain("Commenter");
      expect(ui.getByText("Effective: Editor via workspace")).toBeTruthy();
      fireEvent.click(permission);
      const choices = within(await ui.findByRole("listbox")).getAllByRole("option");
      expect(choices.map((choice) => choice.textContent)).toEqual(
        recordType === "project" || recordType === "table"
          ? ["Viewer", "Commenter", "Editor", "Owner"]
          : ["Viewer", "Editor", "Owner"],
      );
      fireEvent.click(choices.find((choice) => choice.textContent === "Editor")!);
      expect(await ui.findByRole("dialog", { name: "Change access?" })).toBeTruthy();
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);

function renderTable(canManage: boolean) {
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <ShareAccessSheet
        entityId="launch"
        name="Launch"
        recordType="table"
        canManage={canManage}
        description="Share"
        effect={() => ""}
        people={[{ entityId: "alice", name: "Alice", email: "alice@example.com" }]}
        members={[{ actorEntityId: "alice", level: "view", isLastActiveOwner: false }]}
        pending={false}
        onClose={() => {}}
        onSave={async () => {}}
      />
    </QueryClientProvider>,
    { wrapper: TooltipProvider },
  );
  return { client, ui };
}

test("nonmanagers see workspace and direct access without controls to change them", () => {
  const { client, ui } = renderTable(false);
  try {
    expect(ui.getByText("General access · Workspace can edit")).toBeTruthy();
    expect(ui.getByText("Viewer")).toBeTruthy();
    expect(ui.getByText("Effective: Editor via workspace")).toBeTruthy();
    expect(ui.queryByRole("combobox")).toBeNull();
    expect(ui.queryByLabelText("Remove Alice’s access")).toBeNull();
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("making a table private requires review of the workspace access being removed", async () => {
  const { client, ui } = renderTable(true);
  try {
    fireEvent.click(ui.getByRole("combobox", { name: "General access" }));
    fireEvent.click(await ui.findByRole("option", { name: "Private" }));
    const dialog = within(await ui.findByRole("dialog", { name: "Make Launch private?" }));
    expect(dialog.getByText(/lose access.*all its rows/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Make private" }));
    expect(save).toHaveBeenCalledWith({ workspaceLevel: null, expectedWorkspaceLevel: "edit" });
  } finally {
    ui.unmount();
    client.clear();
  }
});
