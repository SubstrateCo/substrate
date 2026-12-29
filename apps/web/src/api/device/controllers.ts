import { mcpConnectionSchema } from "@substrate/contracts/harness-runtime";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";
import type { DeviceConnection } from "@substrate/device-client";

import { waitForDeviceMcpSignIn } from "./mcp-oauth";
import { getDeviceRuntime, resolveDevice } from "./runtime";
import { setDeviceControllers } from "@/lib/desktop/agents/device-controllers";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";
import { localDeviceBridge } from "@/lib/desktop/bridges";

const pendingChallenges = new WeakMap<
  DeviceConnection,
  Map<string, { challengeId: string; abort: AbortController }>
>();

export function remoteLocalConfiguration(
  _harness: HarnessKind,
  agentId: string,
): { controller?: LocalConfigurationController } | undefined {
  const runtime = getDeviceRuntime();
  const organizationId = runtime.organizationId;
  const selected = resolveDevice(organizationId, undefined, agentId);
  if (selected.kind === "unavailable") return {};
  const client = selected.connection.client;
  return {
    controller: {
      scan: () => client.harnessConfig({ organizationId, agentId }),
      saveSkill: async (input) => {
        await client.harnessSkillSave({
          organizationId,
          agentId,
          skill: { ...input, id: input.id ?? input.name },
        });
      },
      deleteSkill: async (skillId) => {
        await client.harnessSkillDelete({ organizationId, agentId, skillId });
      },
      clearWorkspace: async () => {
        await client.clearWorkspace({ organizationId, agentId });
      },
      chooseWorkspace: async () => {
        if (selected.device.deviceId === runtime.localDeviceId && localDeviceBridge()) {
          const path = await localDeviceBridge()!.pickLocalFolder();
          if (path) await client.setWorkspace({ organizationId, agentId, path });
          return;
        }
        throw new Error("Browse the folders on this device to choose a working folder.");
      },
      resetDefaults: async () => {
        await client.harnessResetDefaults({ organizationId, agentId });
      },
    },
  };
}

export function remoteMcpConnections(
  organizationId: string,
  agentId?: string,
): { controller?: McpConnectionsController } | undefined {
  const selected = resolveDevice(organizationId, undefined, agentId);
  if (selected.kind === "unavailable") return {};
  const client = selected.connection.client;
  let challenges = pendingChallenges.get(selected.connection);
  if (!challenges) {
    challenges = new Map<string, { challengeId: string; abort: AbortController }>();
    pendingChallenges.set(selected.connection, challenges);
  }
  const activeChallenges = challenges;
  const controller: McpConnectionsController = {
    deviceId: selected.device.deviceId,
    list: () => client.mcpList({ organizationId }),
    save: async (input) => {
      const connection = mcpConnectionSchema.parse({
        ...input.connection,
        id: input.connection.id ?? crypto.randomUUID(),
      });
      const saved = await client.mcpSave({
        organizationId,
        connection,
        secrets: input.secrets,
        discoverAuth: input.discoverAuth,
      });
      if (!("id" in saved)) return saved;
      if (input.agentId)
        await client.mcpSetAgent({
          organizationId,
          agentId: input.agentId,
          connectionId: saved.id,
          enabled: true,
        });
      return saved;
    },
    delete: async (id) => {
      await client.mcpDelete({ organizationId, id });
    },
    setAgent: async (input) => {
      await client.mcpSetAgent({ organizationId, ...input });
    },
    test: (id) => client.mcpTest({ organizationId, id }),
    signIn: async (id) => {
      // Open in the gesture before awaiting the challenge so popup blockers do not strand sign-in.
      const shell = localDeviceBridge();
      const popup = shell ? null : window.open("about:blank", "_blank");
      if (!shell && !popup) throw new Error("Allow this sign-in window, then try again.");
      if (popup) popup.opener = null;
      try {
        const challenge = await client.mcpOAuthChallenge({
          organizationId,
          id,
          localCallback:
            selected.connection.target.routes?.[0]?.kind === "local" ||
            !!selected.connection.target.bootstrapToken,
        });
        const abort = new AbortController();
        activeChallenges.set(id, { challengeId: challenge.challengeId, abort });
        const url = new URL(challenge.authUrl);
        if (!["http:", "https:"].includes(url.protocol))
          throw new Error("The provider returned an invalid sign-in link.");
        if (shell) await shell.openExternal(url.href);
        else if (popup) popup.location.href = url.href;
        await waitForDeviceMcpSignIn(
          selected.connection,
          organizationId,
          id,
          challenge.expiresAt,
          abort.signal,
        );
        activeChallenges.delete(id);
        popup?.close();
      } catch (error) {
        const challenge = activeChallenges.get(id);
        activeChallenges.delete(id);
        if (challenge) {
          challenge.abort.abort();
          await client
            .mcpOAuthCancel({ organizationId, challengeId: challenge.challengeId })
            .catch(() => {});
        }
        popup?.close();
        throw error;
      }
    },
    cancelSignIn: async (id) => {
      const challenge = activeChallenges.get(id);
      if (!challenge) return;
      challenge.abort.abort();
      activeChallenges.delete(id);
      await client.mcpOAuthCancel({ organizationId, challengeId: challenge.challengeId });
    },
    signOut: async (id) => {
      await client.mcpSignOut({ organizationId, id });
    },
    catalogLogos: () => client.mcpCatalogLogos({ organizationId }),
    favicon: (id, revision) => client.mcpFavicon({ organizationId, id, revision }),
  };
  return { controller };
}

setDeviceControllers({ local: remoteLocalConfiguration, mcp: remoteMcpConnections });
