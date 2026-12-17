import "@/components/test-support";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import type { AgentSection } from "./configuration-sections";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { queryKeys } = await import("@/queries/keys");
const { AgentConfiguration } = await import("./agent-configuration");

type SkillChange = Parameters<Parameters<HarnessAPI["onSkillsChange"]>[0]>[0];

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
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
      list: mock(async () => []),
      catalogLogos: mock(async () => ({})),
    },
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
    connections: [],
    canPublish: true,
  });
  function page(section: AgentSection, current = true) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <AgentConfiguration
            agentId="agent"
            harness="codex"
            section={section}
            homeDevice={{ name: "Home desktop", current }}
          />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  function changed() {
    for (const listener of listeners) listener({ organizationId: "org", agentId: "agent" });
  }
  return { bridge, client, listeners, page, changed };
}

test("managed MCP catalog and connections use desktop logos even away from the agent's home", async () => {
  const logo = "data:image/svg+xml;base64,PHN2Zy8+";
  for (const tier of ["workspace", "personal"] as const) {
    const f = fixture();
    f.bridge.mcp.catalogLogos.mockImplementation(async () => ({ linear: logo }));
    f.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
      connections: [
        {
          id: "linear",
          name: "Linear",
          endpoint: "https://mcp.linear.app/mcp",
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
    if (tier === "personal")
      fireEvent.mouseDown(view.getByRole("tab", { name: "Personal" }), {
        button: 0,
        ctrlKey: false,
      });
    const connections = view.getByRole("list", { name: "Configured connections" });
    await waitFor(() => expect(connections.querySelector("img")?.getAttribute("src")).toBe(logo));
    fireEvent.click(view.getByRole("button", { name: "Browse catalog" }));
    const catalog = view.getByRole("list", { name: "MCP servers" });
    await waitFor(() => expect(catalog.querySelector("img")?.getAttribute("src")).toBe(logo));
    expect(f.bridge.mcp.list).not.toHaveBeenCalled();
    cleanup();
    f.client.clear();
  }
});

test("agent configuration MCP view reads connections with zero skill reads or subscriptions", async () => {
  const f = fixture();
  const view = render(f.page("mcps"));
  expect(f.bridge.mcp.list).toHaveBeenCalledTimes(0);
  fireEvent.mouseDown(view.getByRole("tab", { name: "This desktop" }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() => expect(f.bridge.mcp.list).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(f.client.getQueryData(queryKeys.mcpConnections("user", "org"))).toEqual([]),
  );
  expect(f.bridge.mcp.catalogLogos).toHaveBeenCalledTimes(1);
  expect(f.bridge.synchronize).toHaveBeenCalledTimes(2);
  expect({
    configurationReads: f.bridge.scanConfiguration.mock.calls.length,
    packageReads: f.bridge.scanSkillPackages.mock.calls.length,
    skillSubscriptions: f.bridge.onSkillsChange.mock.calls.length,
  }).toEqual({ configurationReads: 0, packageReads: 0, skillSubscriptions: 0 });
  expect(f.listeners.size).toBe(0);
});

test("agent configuration navigation loads Skills and refreshes only while Skills is active", async () => {
  const f = fixture();
  const view = render(f.page("mcps"));
  fireEvent.mouseDown(view.getByRole("tab", { name: "This desktop" }), {
    button: 0,
    ctrlKey: false,
  });
  await waitFor(() => expect(f.bridge.mcp.list).toHaveBeenCalledTimes(1));
  view.rerender(f.page("skills"));
  await waitFor(() => expect(view.getByText("release-notes")).toBeDefined());
  expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(1);
  expect(f.bridge.scanConfiguration).toHaveBeenLastCalledWith({
    agentId: "agent",
    harness: "codex",
  });
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(1);
  expect(f.listeners.size).toBe(1);
  await act(async () => {
    f.changed();
  });
  await waitFor(() => expect(f.bridge.scanConfiguration).toHaveBeenCalledTimes(2));
  expect(f.bridge.scanSkillPackages).toHaveBeenCalledTimes(2);
  view.rerender(f.page("mcps"));
  fireEvent.mouseDown(view.getByRole("tab", { name: "This desktop" }), {
    button: 0,
    ctrlKey: false,
  });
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
  expect(f.listeners.size).toBe(1);
});

test("agent configuration away from home does not read local skills or MCP connections", async () => {
  const f = fixture();
  const view = render(f.page("mcps", false));
  fireEvent.mouseDown(view.getByRole("tab", { name: "This desktop" }), {
    button: 0,
    ctrlKey: false,
  });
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
