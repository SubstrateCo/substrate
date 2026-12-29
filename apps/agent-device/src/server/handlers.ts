import { turnRunView } from "@substrate/client-storage/agent-work";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { createHarnessController } from "../harness/controller/harness-controller.ts";
import { requireHomedHere } from "../harness/controller/local-configuration.ts";
import type { oauthChallenges } from "../mcp/challenges.ts";
import type { createMcpConnectionService } from "../mcp/connection-service.ts";
import type { DeviceAuthority } from "../platform/authority.ts";
import type { AutonomousHost } from "../runtime/host.ts";
import { aggregateUsage, bucketStarts, usageModelIds } from "../runtime/usage/aggregate.ts";
import type { createUsagePriceCache } from "../runtime/usage/price-cache.ts";
import { browseWorkspaces, workspacePath } from "../runtime/workspaces.ts";
import type { DeviceHandlers } from "./api.ts";
import type { ClientSession } from "./sessions.ts";
import { transcriptPage } from "./transcripts.ts";
import { z } from "zod";

export function createDeviceHandlers(options: {
  host: AutonomousHost;
  authority: DeviceAuthority;
  harness: ReturnType<typeof createHarnessController>;
  mcp(organizationId: string): ReturnType<typeof createMcpConnectionService>;
  challenges: ReturnType<typeof oauthChallenges>;
  usagePrices: Pick<ReturnType<typeof createUsagePriceCache>, "read">;
  workspaceRoots?: readonly string[];
  dataDirectory: string;
}): DeviceHandlers {
  const { host, authority, harness } = options;
  const jobs = new Map<string, string>();
  const logins = new Map<string, string>();
  const agent = async (organizationId: string, agentId: string) => {
    authority.requireOrganization(organizationId);
    const current = requireHomedHere(await authority.catalogFor(organizationId), agentId);
    if (current.organizationId !== organizationId) throw new Error("Agent workspace mismatch.");
    return current;
  };
  const kind = async (organizationId: string, agentId: string): Promise<HarnessKind> =>
    (await agent(organizationId, agentId)).harness;
  const owns = (owners: Map<string, string>, id: string, organizationId: string) => {
    if (owners.get(id) !== organizationId) throw new Error("Job workspace mismatch.");
  };
  const page = <T>(entries: T[], cursor?: string) => {
    const offset = cursor === undefined ? 0 : z.coerce.number().int().nonnegative().parse(cursor);
    return {
      entries: entries.slice(offset, offset + 500),
      nextCursor: entries.length > offset + 500 ? String(offset + 500) : null,
    };
  };
  const runs = async (
    organizationId: string,
    agentId: string,
    turnId: string,
    session: ClientSession,
  ) => {
    if (!session.organizationIds.includes(organizationId))
      throw new Error("Workspace access denied.");
    authority.requireOrganization(organizationId);
    const entries = await host.store.turnRuns.forTurn(organizationId, turnId);
    if (!entries.length) throw new Error("Local turn not found.");
    if (entries.some((run) => run.userAgentId !== agentId)) throw new Error("Turn agent mismatch.");
    return entries;
  };
  const configuration = async (organizationId: string, agentId: string) =>
    harness.run("scanConfiguration", { agentId, harness: await kind(organizationId, agentId) });
  return {
    homedAgents: ({ organizationId }) => host.runtimeFor(organizationId).homedAgents(),
    usage: async ({ organizationId, days }) => {
      const now = Date.now();
      const attempts = await host.store.events.usage(
        organizationId,
        bucketStarts(days, now)[0]!,
        now + 1,
      );
      return aggregateUsage(
        attempts,
        days,
        now,
        await options.usagePrices.read(usageModelIds(attempts)),
      );
    },
    runs: async ({ organizationId, agentId, turnId, cursor }, session) =>
      page((await runs(organizationId, agentId, turnId, session)).map(turnRunView), cursor),
    transcripts: async ({ organizationId, agentId, turnId, cursor }, session) => {
      await runs(organizationId, agentId, turnId, session);
      return transcriptPage(host.store.events, { organizationId, turnId, cursor });
    },
    runEvents: async ({ organizationId, agentId, turnId, attempt, cursor }, session) => {
      await runs(organizationId, agentId, turnId, session);
      return transcriptPage(host.store.events, { organizationId, turnId, cursor, attempt });
    },
    memoryRead: async ({ organizationId, agentId }) => {
      await agent(organizationId, agentId);
      return host.runtimeFor(organizationId).memoryList(agentId);
    },
    memoryUpdate: async ({ organizationId, agentId, id, text }) => {
      await agent(organizationId, agentId);
      const runtime = host.runtimeFor(organizationId);
      if (!(await runtime.memoryList(agentId)).some((entry) => entry.id === id))
        throw new Error("Memory not found.");
      await runtime.memoryUpdate(id, text);
      const entry = (await runtime.memoryList(agentId)).find((entry) => entry.id === id);
      if (!entry) throw new Error("Memory not found.");
      return entry;
    },
    memoryDelete: async ({ organizationId, agentId, id }) => {
      await agent(organizationId, agentId);
      const runtime = host.runtimeFor(organizationId);
      if (!(await runtime.memoryList(agentId)).some((entry) => entry.id === id))
        throw new Error("Memory not found.");
      await runtime.memoryRemove(id);
      return {};
    },
    harnessStatus: async ({ refresh }) =>
      (await harness.run("status", { refresh: refresh ?? false })).harnesses ?? [],
    harnessSync: async () => {
      await harness.run("synchronize");
      return {};
    },
    harnessModels: async ({ organizationId, agentId, harness: harnessKind }) => {
      if (agentId) await agent(organizationId, agentId);
      return harness.run("listModels", { harness: harnessKind, agentId });
    },
    harnessQuota: async ({ harness: harnessKind }) =>
      harness.run("readQuota", { harness: harnessKind }),
    harnessInstall: async ({ organizationId, harness: harnessKind, action }) => {
      const result = await harness.run("installHarness", { harness: harnessKind, action });
      const existing = jobs.get(result.jobId);
      if (existing && existing !== organizationId) throw new Error("Job workspace mismatch.");
      jobs.set(result.jobId, organizationId);
      return result;
    },
    harnessInstallRead: async ({ organizationId, jobId, cursor }) => {
      owns(jobs, jobId, organizationId);
      return harness.run("readInstall", { jobId, cursor });
    },
    harnessInstallCancel: async ({ organizationId, jobId }) => {
      owns(jobs, jobId, organizationId);
      await harness.run("cancelInstall", { jobId });
      return {};
    },
    harnessSignIn: async ({ organizationId, harness: harnessKind, methodId }) => {
      const result = await harness.run("signIn", { harness: harnessKind, methodId });
      const existing = logins.get(result.loginId);
      if (existing && existing !== organizationId) throw new Error("Sign-in workspace mismatch.");
      logins.set(result.loginId, organizationId);
      return result;
    },
    harnessSignInRead: async ({ organizationId, loginId, cursor }) => {
      owns(logins, loginId, organizationId);
      return harness.run("readSignIn", { loginId, cursor });
    },
    harnessSignInInput: async ({ organizationId, loginId, text }) => {
      owns(logins, loginId, organizationId);
      await harness.run("sendSignInInput", { loginId, text });
      return {};
    },
    harnessSignInCancel: async ({ organizationId, loginId }) => {
      owns(logins, loginId, organizationId);
      await harness.run("cancelSignIn", { loginId });
      return {};
    },
    harnessSignOut: async ({ harness: harnessKind }) => {
      await harness.run("signOut", { harness: harnessKind });
      return {};
    },
    harnessConfig: ({ organizationId, agentId }) => configuration(organizationId, agentId),
    harnessResetDefaults: async ({ organizationId, agentId }) => {
      await harness.run("synchronize");
      await harness.run("resetDefaults", { agentId, harness: await kind(organizationId, agentId) });
      return {};
    },
    harnessSkillPackages: async ({ organizationId, agentId }) =>
      harness.run("scanSkillPackages", { agentId, harness: await kind(organizationId, agentId) }),
    harnessSkillPreview: async ({ organizationId, agentId, source }) =>
      harness.run("previewSkillSource", {
        agentId,
        harness: await kind(organizationId, agentId),
        source,
      }),
    harnessSkillInstallPackage: async ({ organizationId, agentId, source, name }) => {
      await harness.run("installSkillPackage", {
        agentId,
        harness: await kind(organizationId, agentId),
        source,
        name,
      });
      return {};
    },
    harnessSkillRemovePackage: async ({ organizationId, agentId, name }) => {
      await harness.run("removeSkillPackage", {
        agentId,
        harness: await kind(organizationId, agentId),
        name,
      });
      return {};
    },
    harnessSkillUpdatePackages: async ({ organizationId, agentId }) => {
      await harness.run("updateSkillPackages", {
        agentId,
        harness: await kind(organizationId, agentId),
        scheduled: false,
      });
      return {};
    },
    harnessSkillUpdateFrequency: async ({ organizationId, agentId, frequency }) => {
      await harness.run("setSkillUpdateFrequency", {
        agentId,
        harness: await kind(organizationId, agentId),
        frequency,
      });
      return {};
    },
    harnessSkills: async ({ organizationId, agentId }) =>
      (await configuration(organizationId, agentId)).skills,
    harnessSkillSave: async ({ organizationId, agentId, skill }) => {
      await harness.run("saveSkill", {
        agentId,
        harness: await kind(organizationId, agentId),
        ...skill,
      });
      return {};
    },
    harnessSkillDelete: async ({ organizationId, agentId, skillId }) => {
      await harness.run("deleteSkill", {
        agentId,
        harness: await kind(organizationId, agentId),
        id: skillId,
      });
      return {};
    },
    workspaceBrowse: ({ path }) => browseWorkspaces(path, options.workspaceRoots),
    workspaceSet: async ({ organizationId, agentId, path }) => {
      await agent(organizationId, agentId);
      await host.store.workspaces.set(
        organizationId,
        agentId,
        await workspacePath(path, options.workspaceRoots, options.dataDirectory),
        Date.now(),
      );
      host.runtimeFor(organizationId).agentsChanged();
      return {};
    },
    workspaceClear: async ({ organizationId, agentId }) => {
      await agent(organizationId, agentId);
      await host.store.workspaces.set(organizationId, agentId, null, Date.now());
      host.runtimeFor(organizationId).agentsChanged();
      return {};
    },
    mcpList: ({ organizationId }) => options.mcp(organizationId).list(),
    mcpSave: async ({ organizationId, connection, secrets, discoverAuth }) => {
      const result = await options.mcp(organizationId).save({ connection, secrets, discoverAuth });
      if (result.credentialsRequired) return { credentialsRequired: result.credentialsRequired };
      if (!result.id) throw new Error("Credentials required.");
      return { id: result.id, signInRequired: result.signInRequired };
    },
    mcpDelete: async ({ organizationId, id }) => {
      await options.mcp(organizationId).delete({ id });
      return {};
    },
    mcpSetAgent: async ({ organizationId, agentId, connectionId, enabled }) => {
      await agent(organizationId, agentId);
      await options.mcp(organizationId).setAgent({ agentId, connectionId, enabled });
      return {};
    },
    mcpTest: ({ organizationId, id }) => options.mcp(organizationId).test({ id }),
    mcpOAuthChallenge: ({ organizationId, id, localCallback }, session) =>
      options.challenges.start(organizationId, id, options.mcp(organizationId), {
        userId: session.userId,
        localCallback,
      }),
    mcpOAuthComplete: async (input, session) => {
      await options.challenges.complete(input.organizationId, session.userId, input);
      return {};
    },
    mcpOAuthCancel: async ({ organizationId, challengeId }) => {
      await options.challenges.cancel(organizationId, challengeId);
      return {};
    },
    mcpSignOut: async ({ organizationId, id }) => {
      await options.mcp(organizationId).signOut({ id });
      return {};
    },
    mcpCatalogLogos: ({ organizationId }) => options.mcp(organizationId).catalogLogos(),
    mcpFavicon: ({ organizationId, id, revision }) =>
      options.mcp(organizationId).favicon({ id, revision }),
  };
}
