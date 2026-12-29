import type { SaveAgentInput, UpdateAgentInput } from "@substrate/contracts/agents";

import "@/components/test-support";
import {
  marketplaceTemplates,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";
import { harnessKinds, type HarnessKind } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { installHarnessDeviceFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const saveAgent = mock(async (_input: SaveAgentInput): Promise<{ id: string }> => {
  throw new Error("Agent creation was not configured.");
});
const updateAgent = mock(async (_input: UpdateAgentInput) => {});
const listManagedMcp = mock(
  async (): Promise<{ connections: ManagedConnection[]; canPublish: boolean }> => ({
    connections: [],
    canPublish: true,
  }),
);
const assign = mock(async (_agentId: string, _enabled: boolean) => {});
const assignedConnections: string[] = [];
await mock.module("@/api/agents/managed-mcp", () => ({
  listManagedMcp,
  createManagedMcp: async () => {
    throw new Error("Unexpected connection creation.");
  },
  managedMcpConnection: (id: string) => ({
    assign: async (agentId: string, enabled: boolean) => {
      assignedConnections.push(id);
      await assign(agentId, enabled);
    },
  }),
}));
const unusedRequest = async () => {
  throw new Error("Unexpected agent request.");
};

await mock.module("@/api/agents/requests", () => ({
  saveAgent,
  updateAgent,
  createExternalAgent: unusedRequest,
  listAgentDevices: unusedRequest,
  listAgents: unusedRequest,
  deleteAgent: unusedRequest,
  saveAgentTriggers: unusedRequest,
  setAgentHomeDevice: unusedRequest,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { queryKeys } = await import("@/queries/keys");
const { MarketplaceInstallDialog } = await import("./install-dialog");

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  clearHarnessDeviceFixture();
  listManagedMcp.mockReset();
  listManagedMcp.mockImplementation(async () => ({ connections: [], canPublish: true }));
  assign.mockClear();
  assignedConnections.length = 0;
});

for (const { failure, harness, label } of [
  { failure: "avatar", harness: "codex", label: "Codex" },
  { failure: "skill", harness: "antigravity", label: "Google Antigravity" },
] as const)
  test(`retry after ${failure} save fails reuses the created agent and its original harness`, async () => {
    const template = marketplaceTemplates[0]!;
    const agents = new Map<string, SaveAgentInput>();
    const avatars = new Map<string, UpdateAgentInput["avatar"]>();
    let avatarFailed = false;
    let skillFailed = false;
    saveAgent.mockClear();
    updateAgent.mockClear();
    saveAgent.mockImplementation(async (input) => {
      const id = `agent-${agents.size + 1}`;
      agents.set(id, input);
      return { id };
    });
    updateAgent.mockImplementation(async (input) => {
      if (failure === "avatar" && !avatarFailed) {
        avatarFailed = true;
        throw new Error("Avatar save failed.");
      }
      avatars.set(input.id, input.avatar);
    });
    const ready = new Set<HarnessKind>([harness]);
    const bridge = {
      synchronize: async () => ({ connected: true, organizationId: "org" }),
      status: async () => ({
        connected: true,
        organizationId: "org",
        harnesses: harnessKinds.map((harness) => ({
          harness,
          available: ready.has(harness),
          docsUrl: "https://example.test/setup",
          missing: ready.has(harness)
            ? undefined
            : { code: "not-installed", message: "Not installed." },
        })),
      }),
      listModels: async ({ harness }: { harness: HarnessKind }) => ({
        harness,
        status: "ready",
        models: [{ id: `${harness}-model`, name: `${harness} model`, isDefault: true }],
      }),
      resetDefaults: mock(async (_input: Parameters<HarnessAPI["resetDefaults"]>[0]) => {}),
      scanConfiguration: async () => ({ skills: [], mcpServers: [], workspace: null }),
      saveSkill: mock(async () => {
        throw new Error("Marketplace skills must use the package installer.");
      }),
      installSkillPackage: mock(
        async (_input: Parameters<HarnessAPI["installSkillPackage"]>[0]) => {
          if (failure === "skill" && !skillFailed) {
            skillFailed = true;
            throw new Error("Skill save failed.");
          }
        },
      ),
      mcp: {
        list: async () => [],
        save: async () => ({ id: "exa" }),
      },
    };
    installHarnessDeviceFixture(bridge, harness);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const installed = mock((_agentId: string) => {});
    const view = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MarketplaceInstallDialog
            template={template}
            onClose={() => {}}
            onRestoreFocus={() => {}}
            onInstalled={installed}
          />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    try {
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", false),
      );
      expect(view.getByRole("radio", { name: new RegExp(label), checked: true })).toBeDefined();
      await act(async () => {
        fireEvent.submit(view.getByRole("button", { name: "Add agent" }).closest("form")!);
      });
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Retry setup" })).toHaveProperty("disabled", false),
      );
      expect(agents.size).toBe(1);
      expect(agents.get("agent-1")).toMatchObject({
        harness,
        model: `${harness}-model`,
        enabled: false,
      });
      expect(installed).not.toHaveBeenCalled();
      expect(view.getByRole("textbox", { name: "Agent name" })).toHaveProperty("disabled", true);
      expect(bridge.resetDefaults).toHaveBeenCalledTimes(failure === "skill" ? 1 : 0);

      await act(async () => {
        ready.add("opencode");
        await client.invalidateQueries({ queryKey: queryKeys.harnessStatus("user", "org") });
      });
      await waitFor(() =>
        expect(
          client.getQueryData(queryKeys.harnessModels("user", "org", "opencode")),
        ).toMatchObject({ status: "ready" }),
      );
      await act(async () => {
        fireEvent.submit(view.getByRole("button", { name: "Retry setup" }).closest("form")!);
      });
      await waitFor(() =>
        expect(installed.mock.calls.map(([agentId]) => agentId)).toEqual(["agent-1"]),
      );

      expect(saveAgent).toHaveBeenCalledTimes(1);
      expect(avatars.get("agent-1")).toEqual(template.avatar);
      expect(updateAgent).toHaveBeenCalledTimes(failure === "avatar" ? 2 : 1);
      expect(updateAgent).toHaveBeenCalledWith({ id: "agent-1", avatar: template.avatar });
      expect(bridge.resetDefaults).toHaveBeenCalledTimes(failure === "skill" ? 2 : 1);
      for (const [input] of bridge.resetDefaults.mock.calls)
        expect(input).toEqual({ harness, agentId: "agent-1" });
      expect(bridge.saveSkill).not.toHaveBeenCalled();
      expect(bridge.installSkillPackage.mock.calls.length).toBeGreaterThan(0);
      for (const [input] of bridge.installSkillPackage.mock.calls)
        expect(input).toMatchObject({ harness, agentId: "agent-1" });
    } finally {
      await act(async () => {
        cleanup();
        client.clear();
      });
    }
  });

function capabilityBridge() {
  return {
    synchronize: async () => ({ connected: true, organizationId: "org" }),
    status: async () => ({
      connected: true,
      organizationId: "org",
      harnesses: harnessKinds.map((harness) => ({
        harness,
        available: true,
        docsUrl: "https://example.test/setup",
      })),
    }),
    listModels: async ({ harness }: { harness: HarnessKind }) => ({
      harness,
      status: "ready",
      models: [{ id: "model", name: "Model", isDefault: true }],
    }),
    resetDefaults: mock(async () => {}),
    scanConfiguration: async () => ({ skills: [], mcpServers: [], workspace: null }),
    installSkillPackage: mock(async () => {}),
    mcp: { list: async () => [], setAgent: mock(async () => {}) },
  };
}

function managedConnection(
  id: string,
  tier: ManagedConnection["tier"],
  connected = true,
): ManagedConnection {
  return {
    id,
    name: `${tier} Exa`,
    tier,
    endpoint: "https://mcp.exa.ai/mcp",
    auth: "oauth",
    tools: ["web_search_exa", "web_fetch_exa"],
    agentIds: [],
    connected,
    canManage: true,
  };
}

function renderCapabilities(template: MarketplaceTemplate, bridge = capabilityBridge()) {
  installHarnessDeviceFixture(bridge);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const installed = mock((_id: string) => {});
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MarketplaceInstallDialog
          template={template}
          onClose={() => {}}
          onRestoreFocus={() => {}}
          onInstalled={installed}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...view, client, bridge, installed };
}

test.each([
  { action: "keep Claude", harness: "claude", model: "claude-other" },
  { action: "switch to OpenCode", harness: "opencode", model: "opencode-default" },
])("after OpenCode becomes ready late, $action", async ({ harness: expectedHarness, model }) => {
  const slower = Promise.withResolvers<void>();
  const bridge = capabilityBridge();
  bridge.listModels = async ({ harness }) => {
    if (harness === "opencode") await slower.promise;
    return {
      harness,
      status: "ready",
      models: [
        { id: `${harness}-default`, name: `${harness} default`, isDefault: true },
        { id: `${harness}-other`, name: `${harness} other`, isDefault: false },
      ],
    };
  };
  saveAgent.mockClear();
  saveAgent.mockImplementation(async () => ({ id: "agent-1" }));
  updateAgent.mockImplementation(async () => {});
  const view = renderCapabilities(marketplaceTemplates[0]!, bridge);
  try {
    fireEvent.click(await view.findByRole("option", { name: "claude other" }));
    await act(async () => slower.resolve());
    const openCode = await view.findByRole("radio", { name: /OpenCode Ready/ });
    if (expectedHarness === "opencode") fireEvent.click(openCode);
    await act(async () => {
      fireEvent.submit(view.getByRole("button", { name: "Add agent" }).closest("form")!);
    });
    await waitFor(() => expect(saveAgent).toHaveBeenCalledTimes(1));
    expect(saveAgent.mock.calls[0]?.[0]).toMatchObject({ harness: expectedHarness, model });
    await waitFor(() => expect(view.installed).toHaveBeenCalledWith("agent-1"));
  } finally {
    slower.resolve();
    cleanup();
    view.client.clear();
  }
});

test("waits for connection loads, then suggests a compatible workspace connection without attaching it", async () => {
  const template = marketplaceTemplates.find((entry) => entry.id === "research-analyst")!;
  const personal = managedConnection("personal", "personal");
  const workspace = managedConnection("workspace", "workspace");
  let finish!: (value: { connections: ManagedConnection[]; canPublish: boolean }) => void;
  listManagedMcp.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  saveAgent.mockImplementation(async () => ({ id: "agent-workspace" }));
  updateAgent.mockImplementation(async () => {});
  const view = renderCapabilities(template);
  try {
    await waitFor(() => expect(finish).toBeDefined());
    expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", true);
    await act(async () => finish({ connections: [personal, workspace], canPublish: true }));
    const picker = view.getByRole("combobox", { name: /Public web research with Exa/ });
    await waitFor(() => expect(picker.textContent).toContain("workspace Exa · Workspace"));
    expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", false);
    expect(assign).not.toHaveBeenCalled();
    expect(view.bridge.mcp.setAgent).not.toHaveBeenCalled();
    listManagedMcp.mockImplementation(async () => ({
      connections: [personal, workspace],
      canPublish: true,
    }));
    await act(async () => {
      fireEvent.submit(view.getByRole("button", { name: "Add agent" }).closest("form")!);
    });
    await waitFor(() => expect(view.installed).toHaveBeenCalledWith("agent-workspace"));
    expect(assign).toHaveBeenCalledWith("agent-workspace", true);
    expect(assignedConnections).toEqual(["workspace"]);
  } finally {
    cleanup();
    view.client.clear();
  }
});

test("keeps an explicit skip on refresh and installs without attaching the suggested connection", async () => {
  const template = marketplaceTemplates.find((entry) => entry.id === "research-analyst")!;
  listManagedMcp.mockImplementation(async () => ({
    connections: [managedConnection("workspace", "workspace")],
    canPublish: true,
  }));
  saveAgent.mockImplementation(async () => ({ id: "agent-skipped" }));
  updateAgent.mockImplementation(async () => {});
  const view = renderCapabilities(template);
  try {
    const picker = view.getByRole("combobox", { name: /Public web research with Exa/ });
    await waitFor(() => expect(picker.textContent).toContain("workspace Exa · Workspace"));
    fireEvent.keyDown(picker, { key: "ArrowDown" });
    fireEvent.click(await view.findByRole("option", { name: "Skip for now" }));
    await act(async () => {
      await view.client.invalidateQueries({
        queryKey: queryKeys.managedMcpConnections("user", "org"),
      });
    });
    await waitFor(() => expect(picker.textContent).toContain("Skip for now"));
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", false),
    );
    await act(async () => {
      fireEvent.submit(view.getByRole("button", { name: "Add agent" }).closest("form")!);
    });
    await waitFor(() => expect(view.installed).toHaveBeenCalledWith("agent-skipped"));
    expect(assign).not.toHaveBeenCalled();
    expect(view.bridge.mcp.setAgent).not.toHaveBeenCalled();
  } finally {
    cleanup();
    view.client.clear();
  }
});

test("does not suggest disconnected workspace connections and requires a compatible choice for required capabilities", async () => {
  const research = marketplaceTemplates.find((entry) => entry.id === "research-analyst")!;
  const template = {
    ...research,
    requirements: research.requirements.map((requirement) => ({
      ...requirement,
      optional: false,
      localOption: undefined,
    })),
  };
  listManagedMcp.mockImplementation(async () => ({
    connections: [managedConnection("workspace", "workspace", false)],
    canPublish: true,
  }));
  const view = renderCapabilities(template);
  try {
    const picker = view.getByRole("combobox", { name: /Public web research with Exa/ });
    await waitFor(() => expect(picker).toHaveProperty("disabled", false));
    expect(picker.textContent).toContain("Choose connection");
    expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", true);
    await act(async () => {
      view.client.setQueryData(queryKeys.managedMcpConnections("user", "org"), {
        connections: [
          managedConnection("workspace", "workspace", false),
          managedConnection("personal", "personal"),
        ],
        canPublish: true,
      });
    });
    await waitFor(() => expect(picker.textContent).toContain("personal Exa · Personal"));
    expect(view.getByRole("button", { name: "Add agent" })).toHaveProperty("disabled", false);
    expect(assign).not.toHaveBeenCalled();
  } finally {
    cleanup();
    view.client.clear();
  }
});
