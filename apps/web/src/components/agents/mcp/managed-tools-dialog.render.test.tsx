import { ApiError } from "@substrate/contracts/http-result";
import {
  maxManagedTools,
  type ManagedConnection,
  type UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import {
  GOOGLE_WORKSPACE_ENDPOINT,
  googleWorkspaceServices,
  type GoogleConsent,
} from "@substrate/contracts/mcp-connections/google";

import { appProviders } from "@/components/test-support";
import { countArrayReads } from "@/test-support/array-reads";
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
const google = mock(async (_consent: GoogleConsent) => ({ url: "https://accounts.google.com/" }));
let canManage = false;
await mock.module("@/api/agents/managed-mcp", () => ({
  listManagedMcp: async () => ({
    connections: [{ ...connection, canManage }],
    canPublish: false,
  }),
  createManagedMcp: async () => {
    throw new Error("Unexpected connection creation.");
  },
  managedMcpConnection: () => ({ probe, google }),
}));
const { GoogleWorkspaceSetup } = await import("./google-workspace-setup");
const { ManagedToolsDialog } = await import("./managed-tools-dialog");
const { ManagedMcpSetupDialog } = await import("./managed-mcp-setup-dialog");

afterEach(() => {
  cleanup();
  probe.mockClear();
  google.mockClear();
  canManage = false;
});

test.each(["personal", "workspace"] as const)(
  "new Google connections select all apps by default (%s)",
  async (tier) => {
    const { Providers, client } = await appProviders({
      scope: { organizationId: "org", userId: "user" },
    });
    const view = render(
      <Providers>
        <GoogleWorkspaceSetup tier={tier} onClose={() => {}} />
      </Providers>,
    );
    const checkboxes = view.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(googleWorkspaceServices.length);
    for (const checkbox of checkboxes) {
      expect(checkbox.getAttribute("aria-checked")).toBe("true");
    }
    const gmail = view.getByRole("checkbox", { name: "Gmail" });
    fireEvent.click(gmail);
    expect(gmail.getAttribute("aria-checked")).toBe("false");
    client.clear();
  },
);

test("Google workspace expansion keeps published tools and requires attached-agent consent", async () => {
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const view = render(
    <Providers>
      <GoogleWorkspaceSetup
        tier="workspace"
        connection={{
          ...connection,
          endpoint: GOOGLE_WORKSPACE_ENDPOINT,
          auth: "oauth",
          googleLimit: { services: ["drive"], access: "read" },
          googleRevision: 4,
          agentIds: ["agent"],
        }}
        onClose={() => {}}
      />
    </Providers>,
  );
  const drive = view.getByRole("checkbox", { name: "Drive" });
  fireEvent.click(view.getByRole("checkbox", { name: "Gmail" }));
  fireEvent.click(drive);
  const review = view.getByRole("button", { name: "Review access" });
  expect(review).toHaveProperty("disabled", true);
  fireEvent.submit(review.closest("form")!);
  fireEvent.click(drive);
  fireEvent.submit(review.closest("form")!);
  const signIn = view.getByRole("button", { name: "Sign in with Google" });
  expect(signIn).toHaveProperty("disabled", true);
  fireEvent.submit(signIn.closest("form")!);
  fireEvent.click(view.getByRole("checkbox", { name: /all my attached agents/ }));
  fireEvent.submit(signIn.closest("form")!);
  const link = await view.findByRole("link", { name: "Continue in your browser" });
  expect(link.getAttribute("href")).toBe("https://accounts.google.com/");
  expect(google).toHaveBeenCalledTimes(1);
  expect(google).toHaveBeenCalledWith({
    services: ["drive", "gmail"],
    access: "read",
    alias: "",
    revision: 4,
    confirmExpansion: true,
  });
  client.clear();
});

test("failed rediscovery keeps selected tools visible and exposes cached-result recovery", async () => {
  canManage = true;
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const view = render(
    <Providers>
      <ManagedMcpSetupDialog tier="workspace" connectionId={connection.id} onClose={() => {}} />
    </Providers>,
  );
  await waitFor(() => expect(view.getAllByRole("checkbox")).toHaveLength(2));
  fireEvent.click(view.getAllByRole("checkbox")[1]!);
  let reject!: (error: Error) => void;
  probe.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  fireEvent.click(view.getByRole("button", { name: /Discover again/ }));
  await waitFor(() => expect(probe).toHaveBeenCalledTimes(2));
  expect(view.getAllByRole("checkbox")[1]!.getAttribute("aria-checked")).toBe("true");
  reject(new Error("offline"));
  await waitFor(() => expect(view.getByText(/Couldn’t refresh read tools/)).toBeDefined());
  expect(view.getAllByRole("checkbox")[1]!.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: /Discover again/ }));
  await waitFor(() => expect(probe).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(view.queryByText(/Couldn’t refresh read tools/)).toBeNull());
  expect(view.getAllByRole("checkbox")[1]!.getAttribute("aria-checked")).toBe("true");
  probe.mockImplementationOnce(async () => {
    throw new ApiError("FORBIDDEN", "denied", 403);
  });
  fireEvent.click(view.getByRole("button", { name: /Discover again/ }));
  await waitFor(() => expect(view.queryByRole("checkbox")).toBeNull());
  expect(view.queryByRole("button", { name: "Try again" })).toBeNull();
  client.clear();
});

test("switching setup to a missing connection drops the previous tool editor", async () => {
  canManage = true;
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const setup = (id: string) => (
    <Providers>
      <ManagedMcpSetupDialog tier="workspace" connectionId={id} onClose={() => {}} />
    </Providers>
  );
  const view = render(setup(connection.id));
  await waitFor(() => expect(view.getAllByRole("checkbox")).toHaveLength(2));
  view.rerender(setup("missing"));
  await waitFor(() => expect(view.queryAllByRole("checkbox")).toHaveLength(0));
  expect(await view.findByText("Couldn't load this connection")).toBeDefined();
  client.clear();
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
  const tools = [...selected, "extra"];
  const reads = countArrayReads(tools);
  const view = render(
    <Providers>
      <ManagedToolsDialog
        connection={{ ...connection, tools: selected }}
        tools={tools}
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
  expect(reads()).toBeLessThanOrEqual(4 * tools.length);
  fireEvent.change(search, { target: { value: "tool-0" } });
  const removable = view.getByRole("checkbox", { name: "tool-0" });
  expect(removable).toHaveProperty("disabled", false);
  fireEvent.click(removable);
  fireEvent.change(search, { target: { value: "extra" } });
  expect(view.getByRole("checkbox", { name: "extra" })).toHaveProperty("disabled", false);
});
