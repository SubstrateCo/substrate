import {
  maxManagedTools,
  type ManagedConnection,
  type UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";

import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const connection: ManagedConnection = {
  id: "connection",
  name: "Research",
  tier: "workspace",
  endpoint: "https://example.test/mcp",
  auth: "none",
  tools: ["read"],
  agentIds: [],
  connected: true,
  canManage: true,
};
const probe = mock(async () => ({
  tools: ["read", "search"],
  descriptions: {},
  revision: 3,
  hasAssignedAgents: true,
}));
await mock.module("@/api/agents/managed-mcp", () => ({
  listManagedMcp: async () => ({
    connections: [{ ...connection, canManage: false }],
    canPublish: false,
  }),
  createManagedMcp: async () => {
    throw new Error("Unexpected connection creation.");
  },
  managedMcpConnection: () => ({ probe }),
}));
const { ManagedToolsDialog } = await import("./managed-tools-dialog");
const { ManagedMcpSetupDialog } = await import("./managed-mcp-setup-dialog");

afterEach(() => {
  cleanup();
  probe.mockClear();
});

test("setup does not discover or expose tool editing without management access", async () => {
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const view = render(
    <Providers>
      <ManagedMcpSetupDialog tier="workspace" connectionId={connection.id} onClose={() => {}} />
    </Providers>,
  );
  try {
    await waitFor(() => expect(view.getByRole("button", { name: "Done" })).toBeDefined());
    expect(probe).not.toHaveBeenCalled();
    expect(view.queryByRole("button", { name: "Save" })).toBeNull();
    expect(view.queryByRole("checkbox")).toBeNull();
  } finally {
    cleanup();
    client.clear();
  }
});

test("adding tools for attached agents requires confirmation before saving the revision", async () => {
  const Providers = await appProviders();
  const save = mock((_input: UpdateManagedConnectionTools) => {});
  const view = render(
    <Providers>
      <ManagedToolsDialog
        connection={connection}
        tools={["read", "search"]}
        descriptions={{}}
        revision={3}
        hasAssignedAgents
        pending={false}
        error={null}
        onClose={() => {}}
        onSave={save}
        onDiscover={() => {}}
      />
    </Providers>,
  );
  fireEvent.click(view.getByRole("checkbox", { name: "search" }));
  fireEvent.submit(view.getByRole("button", { name: "Save" }).closest("form")!);
  expect(save).not.toHaveBeenCalled();
  expect(
    view.getByRole("heading", { name: "Expand access for all attached agents?" }),
  ).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "Allow tools" }));
  expect(save.mock.calls.map(([input]) => input)).toEqual([
    { revision: 3, tools: ["read", "search"], confirmExpansion: true },
  ]);
});

test("the tool cap prevents bulk and individual additions but still permits removal", async () => {
  const Providers = await appProviders();
  const selected = Array.from({ length: maxManagedTools }, (_, index) => `tool-${index}`);
  const view = render(
    <Providers>
      <ManagedToolsDialog
        connection={{ ...connection, tools: selected }}
        tools={[...selected, "extra"]}
        descriptions={{}}
        revision={3}
        hasAssignedAgents={false}
        pending={false}
        error={null}
        onClose={() => {}}
        onSave={() => {}}
        onDiscover={() => {}}
      />
    </Providers>,
  );
  expect(view.getByRole("button", { name: "Select all" })).toHaveProperty("disabled", true);
  const search = view.getByLabelText("Search tools");
  fireEvent.change(search, { target: { value: "extra" } });
  expect(view.getByRole("checkbox", { name: "extra" })).toHaveProperty("disabled", true);
  fireEvent.change(search, { target: { value: "tool-0" } });
  const removable = view.getByRole("checkbox", { name: "tool-0" });
  expect(removable).toHaveProperty("disabled", false);
  fireEvent.click(removable);
  fireEvent.change(search, { target: { value: "extra" } });
  expect(view.getByRole("checkbox", { name: "extra" })).toHaveProperty("disabled", false);
});
