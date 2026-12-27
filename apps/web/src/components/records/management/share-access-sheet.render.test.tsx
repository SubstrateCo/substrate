import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TooltipProvider } from "@/components/ui/tooltip";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/forms/select-field", () => ({
  SelectField: ({ options }: { options: { value: string }[] }) => (
    <span aria-label="New access">{options.map(({ value }) => value).join(",")}</span>
  ),
}));
const { ShareAccessSheet } = await import("./share-access-sheet");

test("a disabled co-owner does not unlock removal of the last active owner", () => {
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <ShareAccessSheet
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
  (recordType) => {
    const client = new QueryClient();
    const ui = render(
      <QueryClientProvider client={client}>
        <ShareAccessSheet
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
      expect(ui.getByLabelText("New access").textContent).toBe(
        recordType === "project" ? "view,comment,edit,owner" : "view,edit,owner",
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
      expect(permission.textContent).toContain("Can comment");
      fireEvent.click(permission);
      const choices = within(await ui.findByRole("listbox")).getAllByRole("option");
      expect(choices.map((choice) => choice.textContent)).toEqual(
        recordType === "project"
          ? ["Can view", "Can comment", "Can edit", "Owner"]
          : ["Can view", "Can edit", "Owner"],
      );
      fireEvent.click(choices.find((choice) => choice.textContent === "Can edit")!);
      expect(await ui.findByRole("dialog", { name: "Change access?" })).toBeTruthy();
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);
