import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import type { AgentSection } from "./configuration-sections";
import { syncDeviceHomes } from "@/api/device/runtime";
import { platformOrigin } from "@/api/device/runtime";
import "@/components/test-support";
import { deviceA, deviceB } from "@/api/device/test-support";
import { installHarnessDeviceFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { createDeviceEventBatcher } from "@/queries/device/events";
import { afterEach, expect, mock, test } from "bun:test";

const { act, cleanup, fireEvent, render, waitFor, within } = await import("@testing-library/react");

let wide = true;
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => wide,
}));

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { queryKeys } = await import("@/queries/keys");
const { AgentConfiguration } = await import("./agent-configuration");
const { ConnectionsManager } = await import("../mcp/connection-catalogs");

type SkillChange = Parameters<Parameters<HarnessAPI["onSkillsChange"]>[0]>[0];

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  wide = true;
  clearHarnessDeviceFixture();
});

function fixture() {
  const listeners = new Set<(change: SkillChange) => void>();
  const skill = {
    id: "release-notes",
    name: "release-notes",
    description: "Draft release notes",
    content: "# Release notes",
  };
  const bridge = {
    synchronize: mock(async () => ({ connected: true, organizationId: "org" })),
    scanConfiguration: mock(async () => ({
      skills: [skill],
      mcpServers: [],
      workspace: null,
    })),
    scanSkillPackages: mock(async () => ({
      skills: [],
      updates: {
        frequency: "daily",
        lastAttemptAt: null,
        lastSuccessAt: null,
        error: null,
      },
    })),
    onSkillsChange: mock((listener: (change: SkillChange) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    mcp: {
      list: mock(async (): Promise<McpConnectionView[]> => []),
      catalogLogos: mock(async () => ({})),
      favicon: mock(async () => "data:image/x-icon;base64,aWNv"),
      save: mock(async (_input: Parameters<HarnessAPI["mcp"]["save"]>[0]) => ({
        id: "custom",
        signInRequired: false,
      })),
      setAgent: mock(async () => {}),
    },
  };
  installHarnessDeviceFixture(bridge);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
    connections: [],
    canPublish: true,
  });
  function page(section: AgentSection | "manager", current = true) {
    syncDeviceHomes("user", new Map([["agent", current ? deviceA : deviceB]]));
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          {section === "manager" ? (
            <ConnectionsManager />
          ) : (
            <AgentConfiguration
              agentId="agent"
              harness="codex"
              section={section}
              homeDevice={{ name: "Home desktop", current }}
            />
          )}
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  function changed() {
    const batcher = createDeviceEventBatcher(
      { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceA },
      (matches) => {
        void client.invalidateQueries({ predicate: ({ queryKey }) => matches(queryKey) });
      },
    );
    batcher.receive({
      version: 1,
      id: crypto.randomUUID(),
      type: "skills",
      organizationId: "org",
      agentId: "agent",
    });
    batcher.flush();
    batcher.dispose();
  }
  return { bridge, client, listeners, page, changed };
}

test("local connections remain available in a narrow native window", () => {
  wide = false;
  const f = fixture();
  const view = render(f.page("manager"));
  expect(view.getByRole("tab", { name: "Device" })).toBeDefined();
});

test("a wide browser does not offer device-local connections", () => {
  const f = fixture();
  clearHarnessDeviceFixture();
  const view = render(f.page("manager"));
  expect(view.queryByRole("tab", { name: "Device" })).toBeNull();
  expect(view.getByRole("tab", { name: "Personal" })).toBeDefined();
  expect(view.getByRole("tab", { name: "Workspace" })).toBeDefined();
});

test("managed assignment uses desktop logos away from home without exposing management", async () => {
  const logo = "data:image/svg+xml;base64,PHN2Zy8+";
  for (const tier of ["workspace", "personal"] as const) {
    const f = fixture();
    f.bridge.mcp.catalogLogos.mockImplementation(async () => ({ github: logo }));
    f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
      connections: [
        {
          id: "github",
          name: "GitHub",
          endpoint: "https://api.githubcopilot.com/mcp/",
          tier,
          auth: "none",
          tools: [],
          agentIds: [],
          connected: true,
          canManage: false,
        },
      ],
      canPublish: true,
    });
    const view = render(f.page("mcps", false));
    const connections = view.getByRole("list", { name: "Available" });
    await waitFor(() => expect(connections.querySelector("img")?.getAttribute("src")).toBe(logo));
    expect(view.queryByRole("button", { name: "Browse catalog" })).toBeNull();
    expect(f.bridge.mcp.list).not.toHaveBeenCalled();
    view.rerender(f.page("manager"));
    if (tier === "workspace")
      fireEvent.mouseDown(view.getByRole("tab", { name: "Workspace" }), {
        button: 0,
        ctrlKey: false,
      });
    fireEvent.click(view.getByRole("button", { name: "Browse catalog" }));
    const catalog = view.getByRole("list", { name: "Supported connections" });
    expect(within(catalog).queryByRole("button", { name: /^Linear/ })).toBeNull();
    expect(within(catalog).getByRole("button", { name: /^Google Workspace/ })).toBeDefined();
    fireEvent.change(view.getByRole("searchbox", { name: "Search providers" }), {
      target: { value: "github" },
    });
    expect(within(catalog).queryByRole("button", { name: /^Google Workspace/ })).toBeNull();
    const github = within(catalog).getByRole("button", { name: /^GitHub/ });
    await waitFor(() => expect(github.querySelector("img")?.getAttribute("src")).toBe(logo));
    expect(f.bridge.mcp.list).not.toHaveBeenCalled();
    cleanup();
    f.client.clear();
  }
});

test.each(["Personal", "Workspace"])(
  "Google setup uses the %s audience and server callback",
  (scope) => {
    const f = fixture();
    const oauthRedirectUri =
      "https://api.example.test/api/v1/mcp-connections/oauth/browser-callback";
    f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
      connections: [],
      canPublish: true,
      oauthRedirectUri,
    });
    const view = render(f.page("manager"));
    if (scope === "Workspace")
      fireEvent.mouseDown(view.getByRole("tab", { name: scope }), { button: 0, ctrlKey: false });
    fireEvent.click(view.getByRole("button", { name: "Browse catalog" }));
    fireEvent.click(view.getByRole("button", { name: /^Google Workspace/ }));
    fireEvent.click(view.getByRole("button", { name: "Continue" }));
    expect(view.getByDisplayValue(oauthRedirectUri)).toBeDefined();
    const personal = view.queryByRole("link", { name: "Set up Google Personal mode" });
    const shared = view.queryByRole("link", { name: "Create an OAuth client" });
    if (scope === "Personal") {
      expect(personal?.getAttribute("href")).toBe(
        "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true",
      );
      expect(shared).toBeNull();
    } else {
      expect(personal).toBeNull();
      expect(shared?.getAttribute("href")).toBe(
        "https://console.cloud.google.com/auth/clients/create",
      );
    }
  },
);

test("agent configuration MCP view reads connections with zero skill reads or subscriptions", async () => {
  const f = fixture();
  render(f.page("mcps"));
  await waitFor(() => expect(f.bridge.mcp.list).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(f.client.getQueryData(queryKeys.mcpConnections("user", "org"))).toEqual([]),
  );
  expect(f.bridge.mcp.catalogLogos).toHaveBeenCalledTimes(1);
  expect(f.bridge.synchronize).toHaveBeenCalledTimes(0);
  expect({
    configurationReads: f.bridge.scanConfiguration.mock.calls.length,
    packageReads: f.bridge.scanSkillPackages.mock.calls.length,
    skillSubscriptions: f.bridge.onSkillsChange.mock.calls.length,
  }).toEqual({ configurationReads: 0, packageReads: 0, skillSubscriptions: 0 });
  expect(f.listeners.size).toBe(0);
});

test("MCP badges match custom endpoints and only request favicons for missing logos", async () => {
  const f = fixture();
  const logo = "data:image/png;base64,ZXhh";
  f.bridge.mcp.catalogLogos.mockImplementation(async () => ({ exa: logo }));
  const remote = (id: string, url: string, icon: string | null): McpConnectionView => ({
    connection: {
      id,
      name: id,
      url,
      transport: "http",
      headers: {},
      secretHeaders: [],
      auth: { type: "none" },
    },
    agentIds: [],
    signIn: "not-required",
    storedSecrets: [],
    icon,
    updatedAt: 7,
  });
  f.bridge.mcp.list.mockImplementation(async () => [
    remote("search", "https://mcp.exa.ai/mcp?tools=search", null),
    remote("other", "https://mcp.exa.ai.example/mcp", null),
    remote("saved", "https://example.com/mcp", "data:image/png;base64,c2F2ZWQ="),
  ]);
  const view = render(f.page("mcps"));
  await waitFor(() => {
    const images = Array.from(view.container.querySelectorAll("img"), (image) => image.src);
    expect(images).toContain(logo);
    expect(images).toContain("data:image/x-icon;base64,aWNv");
    expect(images).toContain("data:image/png;base64,c2F2ZWQ=");
  });
  expect(f.bridge.mcp.favicon).toHaveBeenCalledTimes(1);
  expect(f.bridge.mcp.favicon).toHaveBeenCalledWith({ id: "other", revision: 7 });
});

test("agent assignment groups sources by attachment and exposes no management controls", async () => {
  const f = fixture();
  f.bridge.mcp.list.mockImplementation(async () => [
    {
      connection: {
        id: "local",
        name: "Local tools",
        transport: "stdio",
        command: "tools",
        args: [],
        environment: {},
        secretEnvironment: [],
        auth: { type: "none" },
      },
      agentIds: ["agent"],
      signIn: "not-required",
      storedSecrets: [],
      icon: null,
      updatedAt: 0,
    },
  ]);
  f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
    connections: [
      {
        id: "personal",
        name: "Personal tools",
        tier: "personal",
        auth: "none",
        connected: true,
        canManage: true,
        endpoint: "https://personal.example/mcp",
        tools: ["read"],
        agentIds: ["agent"],
      },
      {
        id: "workspace",
        name: "Workspace tools",
        tier: "workspace",
        auth: "oauth",
        connected: false,
        canManage: true,
        endpoint: "https://workspace.example/mcp",
        tools: ["read"],
        agentIds: [],
      },
    ],
    canPublish: true,
  });
  const view = render(f.page("mcps"));
  const attached = within(view.getByRole("list", { name: "Attached" }));
  const available = within(view.getByRole("list", { name: "Available" }));
  await waitFor(() =>
    expect(attached.getByRole("button", { name: "Detach Local tools" })).toBeDefined(),
  );
  expect(attached.getByText("Personal tools")).toBeDefined();
  expect(available.getByText("Workspace tools")).toBeDefined();
  expect(
    available.getByRole("button", { name: "Attach Workspace tools" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(available.getByRole("button", { name: "Sign in to Workspace tools" })).toBeDefined();
  expect(view.queryByRole("tab")).toBeNull();
  expect(view.queryByRole("button", { name: /Add custom|Browse catalog/ })).toBeNull();
  expect(view.queryByRole("button", { name: "Tools for Personal tools" })).toBeNull();
  expect(view.queryByRole("button", { name: "Actions for Personal tools" })).toBeNull();
  fireEvent.click(attached.getByRole("button", { name: "Detach Local tools" }));
  await waitFor(() =>
    expect(f.bridge.mcp.setAgent).toHaveBeenCalledWith({
      agentId: "agent",
      connectionId: "local",
      enabled: false,
    }),
  );
});

test("Google assignments distinguish two accounts with the same provider name", () => {
  const f = fixture();
  f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
    canPublish: false,
    connections: ["work", "home"].map((id) => ({
      id,
      name: "Google Workspace",
      endpoint: "https://workspacemcp.googleapis.com/mcp/v1",
      auth: "oauth",
      tier: "personal",
      connected: true,
      canManage: true,
      tools: ["gmail.get_message"],
      agentIds: id === "work" ? ["agent"] : [],
      googleAccount: {
        alias: id,
        email: `${id}@example.test`,
        services: ["gmail"],
        access: "read",
        revision: 1,
      },
    })),
  });
  const view = render(f.page("mcps"));
  const attached = within(view.getByRole("list", { name: "Attached" }));
  const available = within(view.getByRole("list", { name: "Available" }));
  expect(attached.getByText(/work · work@example.test/)).toBeDefined();
  expect(
    available
      .getByRole("button", { name: "Attach Google Workspace (home@example.test)" })
      .hasAttribute("disabled"),
  ).toBe(false);
});

test("standalone management does not require an agent and never offers assignment", async () => {
  const f = fixture();
  f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
    connections: [
      {
        id: "personal",
        name: "Personal tools",
        tier: "personal",
        auth: "none",
        connected: true,
        canManage: true,
        endpoint: "https://personal.example/mcp",
        tools: ["read"],
        agentIds: ["agent"],
      },
      {
        id: "workspace",
        name: "Workspace tools",
        tier: "workspace",
        auth: "none",
        connected: true,
        canManage: false,
        endpoint: "https://workspace.example/mcp",
        tools: ["read"],
        agentIds: [],
      },
    ],
    canPublish: false,
  });
  const view = render(f.page("manager"));
  expect(view.getByRole("tab", { name: "Personal" }).getAttribute("data-state")).toBe("active");
  expect(view.getByRole("button", { name: "Tools for Personal tools" })).toBeDefined();
  const search = view.getByRole("searchbox", { name: "Search connections" });
  fireEvent.change(search, { target: { value: "missing" } });
  expect(view.queryByText("Personal tools")).toBeNull();
  fireEvent.change(search, { target: { value: "personal.example" } });
  expect(view.getByText("Personal tools")).toBeDefined();
  expect(view.queryByRole("button", { name: /Attach|Detach/ })).toBeNull();
  fireEvent.mouseDown(view.getByRole("tab", { name: "Workspace" }), { button: 0, ctrlKey: false });
  expect(view.getByText("Workspace tools")).toBeDefined();
  expect(view.queryByRole("button", { name: "Browse catalog" })).toBeNull();
  expect(view.queryByRole("button", { name: "Tools for Workspace tools" })).toBeNull();
  fireEvent.mouseDown(view.getByRole("tab", { name: "Device" }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Browse catalog" }).hasAttribute("disabled")).toBe(
      false,
    ),
  );
  expect(view.queryByRole("button", { name: /Attach|Detach/ })).toBeNull();
});

test("desktop management creates custom connections without assigning an agent", async () => {
  const f = fixture();
  const view = render(f.page("manager"));
  fireEvent.mouseDown(view.getByRole("tab", { name: "Device" }), {
    button: 0,
    ctrlKey: false,
  });
  const add = await view.findByRole("button", { name: "Add custom" });
  fireEvent.click(add);
  fireEvent.click(view.getByRole("radio", { name: "Local command" }));
  await act(async () => {
    fireEvent.change(view.getByRole("textbox", { name: "Name" }), {
      target: { value: "Local tools" },
    });
  });
  await act(async () => {
    fireEvent.change(view.getByRole("textbox", { name: "Command" }), {
      target: { value: "tools" },
    });
  });
  fireEvent.click(view.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(f.bridge.mcp.save).toHaveBeenCalledTimes(1));
  expect(f.bridge.mcp.save.mock.calls[0]?.[0]).toEqual({
    connection: {
      id: expect.any(String),
      name: "Local tools",
      transport: "stdio",
      command: "tools",
      args: [],
      environment: {},
      secretEnvironment: [],
      auth: { type: "none" },
    },
    secrets: {},
    discoverAuth: false,
  });
  expect(f.bridge.mcp.setAgent).not.toHaveBeenCalled();
});

test("desktop management preserves provider setup without assigning an agent", async () => {
  const f = fixture();
  const view = render(f.page("manager"));
  fireEvent.mouseDown(view.getByRole("tab", { name: "Device" }), {
    button: 0,
    ctrlKey: false,
  });
  const add = await view.findByRole("button", { name: "Browse catalog" });
  fireEvent.click(add);
  expect(view.queryByRole("button", { name: /^Google Workspace/ })).toBeNull();
  expect(view.getByRole("button", { name: /^Linear/ })).toBeDefined();
  fireEvent.change(view.getByRole("searchbox", { name: "Search providers" }), {
    target: { value: "exa" },
  });
  expect(view.queryByRole("button", { name: /^Linear/ })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: /Exa Search the web/ }));
  fireEvent.click(view.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(f.bridge.mcp.save).toHaveBeenCalledTimes(1));
  const input = f.bridge.mcp.save.mock.calls[0]![0];
  expect(input.connection).toMatchObject({
    catalogId: "exa",
    name: "Exa",
    transport: "http",
    url: "https://mcp.exa.ai/mcp",
    auth: { type: "none" },
  });
  expect(input.agentId).toBeUndefined();
  expect(f.bridge.mcp.setAgent).not.toHaveBeenCalled();
});

test("agent configuration navigation loads Skills and refreshes only while Skills is active", async () => {
  const f = fixture();
  const view = render(f.page("mcps"));
  await waitFor(() => expect(f.bridge.mcp.list).toHaveBeenCalledTimes(1));
  view.rerender(f.page("skills"));
  await waitFor(() => expect(view.getByText("release-notes")).toBeDefined());
  expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(1);
  expect(f.bridge.scanConfiguration).toHaveBeenLastCalledWith({
    agentId: "agent",
    harness: "codex",
  });
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(1);
  expect(f.listeners.size).toBe(0);
  await act(async () => {
    f.changed();
  });
  await waitFor(() => expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(2));
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(2);
  view.rerender(f.page("mcps"));
  expect(f.listeners.size).toBe(0);
  await act(async () => {
    f.changed();
    await f.client.invalidateQueries();
  });
  expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(2);
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(2);
  view.rerender(f.page("skills"));
  await waitFor(() => expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(3));
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(3);
  expect(f.listeners.size).toBe(0);
});

test("agent configuration away from home does not read local skills or MCP connections", async () => {
  const f = fixture();
  const view = render(f.page("mcps", false));
  await act(async () => {});
  expect(f.bridge.mcp.list).toHaveBeenCalledTimes(0);
  expect(f.bridge.mcp.catalogLogos).toHaveBeenCalledTimes(1);
  expect(f.bridge.onSkillsChange).toHaveBeenCalledTimes(0);
  expect(view.getByText("Edit on Home desktop")).toBeDefined();
  view.rerender(f.page("skills", false));
  await act(async () => {});
  expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(0);
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(0);
  expect(view.getByText("Edit on Home desktop")).toBeDefined();
});
