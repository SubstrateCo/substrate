import "@/components/test-support";
import type { SaveAgentInput, UpdateAgentInput } from "@substrate/contracts/agents";
import { marketplaceTemplates } from "@substrate/contracts/agents/marketplace";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const saveAgent = mock(async (_input: SaveAgentInput): Promise<{ id: string }> => {
  throw new Error("Agent creation was not configured.");
});
const updateAgent = mock(async (_input: UpdateAgentInput) => {});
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
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
});

for (const failure of ["avatar", "skill"] as const)
  test(`retry after ${failure} save fails reuses the created agent and its original harness`, async () => {
    const template = marketplaceTemplates[0]!;
    const agents = new Map<string, SaveAgentInput>();
    let avatarFailed = false;
    let skillFailed = false;
    saveAgent.mockClear();
    updateAgent.mockClear();
    saveAgent.mockImplementation(async (input) => {
      const id = `agent-${agents.size + 1}`;
      agents.set(id, input);
      return { id };
    });
    updateAgent.mockImplementation(async () => {
      if (failure === "avatar" && !avatarFailed) {
        avatarFailed = true;
        throw new Error("Avatar save failed.");
      }
    });
    const ready = new Set<HarnessKind>(["codex"]);
    const bridge = {
      synchronize: async () => ({ connected: true, organizationId: "org" }),
      status: async () => ({
        connected: true,
        organizationId: "org",
        harnesses: (["opencode", "claude", "codex"] as const).map((harness) => ({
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
      saveSkill: mock(async (_input: Parameters<HarnessAPI["saveSkill"]>[0]) => {
        if (failure === "skill" && !skillFailed) {
          skillFailed = true;
          throw new Error("Skill save failed.");
        }
      }),
      mcp: {
        list: async () => [],
        save: async () => ({ id: "exa" }),
      },
    };
    Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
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
      await act(async () => {
        fireEvent.submit(view.getByRole("button", { name: "Add agent" }).closest("form")!);
      });
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Retry setup" })).toHaveProperty("disabled", false),
      );
      expect(agents.size).toBe(1);
      expect(agents.get("agent-1")).toMatchObject({ harness: "codex", enabled: false });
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
      expect(agents.size).toBe(1);
      expect(installed).toHaveBeenCalledTimes(1);
      expect(updateAgent).toHaveBeenCalledTimes(1);
      expect(updateAgent).toHaveBeenCalledWith({ id: "agent-1", avatar: template.avatar });
      expect(bridge.resetDefaults).toHaveBeenCalledTimes(failure === "skill" ? 2 : 1);
      for (const [input] of bridge.resetDefaults.mock.calls)
        expect(input).toEqual({ harness: "codex", agentId: "agent-1" });
      expect(bridge.saveSkill.mock.calls.length).toBeGreaterThan(0);
      for (const [input] of bridge.saveSkill.mock.calls)
        expect(input).toMatchObject({ harness: "codex", agentId: "agent-1" });
    } finally {
      await act(async () => {
        cleanup();
        client.clear();
      });
    }
  });
