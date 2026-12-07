import type { LocalToolProxy } from "@substrate/contracts/agent-tools/mcp";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type {
  HarnessErrorCode,
  HarnessMcpServer,
  HarnessInstallState,
  HarnessSignInState,
  HarnessKind,
  SkillPackages,
} from "@substrate/contracts/harness-runtime";
import type { HarnessAuthChange, HarnessSkillsChange } from "@substrate/contracts/harness/ipc";

import { DesktopSessionAuthority } from "../../session/desktop-session-authority.ts";
import { HarnessWorkerError } from "../worker/protocol.ts";
import { createHarnessController } from "./harness-controller.ts";

const sessionRef = {
  id: "session-1",
  organizationId: "org-1",
  agentId: "agent-1",
  harness: "codex",
  nativeSessionId: "native-1",
  folder: "main",
  capabilities: {
    steer: false,
    steerEvidence: false,
    compact: false,
    usage: false,
    noAskProfile: true,
    interruptReceipt: false,
  },
  resumed: false,
};

export const catalogAgent: AgentConfiguration = {
  id: "agent-1",
  name: "Agent",
  instructions: "",
  harness: "codex",
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  maxConcurrentTurns: 3,
  avatar: "100000",
  organizationId: "org-1",
};

export const signInId = "6f1c2b9e-3d4a-4f5b-8c7d-9e0f1a2b3c4d";
export const installId = "2a7d4c1e-8b3f-4e6a-9c0d-1f2e3a4b5c6d";

export function fixture(
  beforeScan?: () => Promise<void>,
  storedMcpServers: HarnessMcpServer[] = [],
  options: {
    agents?: AgentConfiguration[];
    homedElsewhere?: string[];
    failExecute?: HarnessErrorCode;
    holdExecute?: () => Promise<void>;
    localToolHandler?: LocalToolProxy;
    signInState?: Partial<HarnessSignInState>;
    installState?: Partial<HarnessInstallState>;
    failInstall?: HarnessErrorCode;
    accountsDirectory?: string;
    pickedWorkspace?: string | null;
    skillPackages?: () => SkillPackages;
    failMarketplaceSkill?: string;
    failMarketplaceReceipt?: boolean;
    failExa?: boolean;
  } = {},
) {
  let session = {
    user: { id: "user-1", emailVerified: true },
    session: { activeOrganizationId: "org-1" },
  };
  let catalogRequests = 0;
  let agents = options.agents ?? [];
  const requests: string[] = [];
  const calls: { method: string; value?: unknown }[] = [];
  const directories: string[] = [];
  let disposed = 0;
  let membership = true;
  let outage: "network" | "server" | undefined;
  let catalogFails = false;
  let localTools: LocalToolProxy | undefined;
  let authChanged: ((harness: HarnessKind) => void) | undefined;
  const authChanges: HarnessAuthChange[] = [];
  const skillsChanges: HarnessSkillsChange[] = [];
  const marketplaceSkills = new Map<
    string,
    { id: string; name: string; description: string; content: string }
  >();
  const exaInstalls: string[] = [];
  const connection = {
    backend: "https://api.example.com",
    fetchAPI: async (url: string) => {
      if (outage === "network") throw new TypeError("fetch failed");
      if (outage === "server") return new Response(null, { status: 503 });
      if (new URL(url).pathname === "/api/auth/get-session") {
        requests.push("session");
        return Response.json(session);
      }
      if (url.includes("get-active-member-role")) {
        requests.push("membership");
        return membership ? Response.json({ role: "member" }) : new Response(null, { status: 403 });
      }
      if (new URL(url).pathname === "/api/v1/organizations/host/apps")
        return Response.json({
          success: true,
          data: {
            organizationId: new URL(url).searchParams.get("organizationId"),
            enabledApps: ["messages", "agents"],
          },
        });
      if (new URL(url).pathname === "/api/v1/agents/marketplace/prepare") {
        requests.push("prepare");
        if (options.failMarketplaceReceipt) return new Response(null, { status: 503 });
        return Response.json({ success: true, data: null });
      }
      requests.push("catalog");
      catalogRequests++;
      if (catalogFails) return new Response("Bad gateway", { status: 502 });
      return Response.json({
        success: true,
        data: {
          agents,
          runSettings: agents.map((agent) => ({
            agentId: agent.id,
            homeDevice: {
              id: "device-1",
              name: "Desktop",
              online: true,
              current: !options.homedElsewhere?.includes(agent.id),
            },
            triggers: [],
          })),
        },
      });
    },
  };
  const authority = new DesktopSessionAuthority(connection);
  const mcpServers = new Map<string, HarnessMcpServer[]>([["org-1/agent-1", storedMcpServers]]);
  const workspaces = new Map<string, string>();
  const controller = createHarnessController({
    ...connection,
    authority,
    onAuthChange: (change) => authChanges.push(change),
    onSkillsChange: (change) => skillsChanges.push(change),
    accountsDirectory: options.accountsDirectory ?? "accounts",
    workspaces: {
      get: async (organizationId, agentId) =>
        workspaces.get(`${organizationId}/${agentId}`) ?? null,
      set: async (organizationId, agentId, path) => {
        const key = `${organizationId}/${agentId}`;
        if (path === null) workspaces.delete(key);
        else workspaces.set(key, path);
      },
    },
    pickWorkspace: async () => options.pickedWorkspace ?? null,
    localToolHandler: options.localToolHandler,
    mcpServers: {
      forAgent: async (organizationId, agentId) =>
        mcpServers.get(`${organizationId}/${agentId}`) ?? [],
      installExa: async (organizationId, agentId) => {
        exaInstalls.push(`${organizationId}/${agentId}`);
        if (options.failExa) throw new Error("Exa is unavailable.");
      },
    },
    createWorker: (directory, _proxy, local, onAuthChange) => {
      authChanged = onAuthChange;
      directories.push(directory);
      localTools = local;
      return {
        request: async (method, ...[value]) => {
          calls.push({ method, value });
          if (method === "execute") {
            // SAFETY: execute values are parsed harness commands.
            const command = value as { type: string };
            if (options.failExecute) throw new HarnessWorkerError(options.failExecute);
            if (command.type === "interrupt") return { stillQueuedInputIds: [] };
            await options.holdExecute?.();
            return command.type === "open" ? sessionRef : undefined;
          }
          if (method === "signIn" || method === "readSignIn")
            return {
              loginId: signInId,
              harness: "claude",
              type: "terminal",
              status: "running",
              output: "Open https://claude.ai/device",
              cursor: 29,
              command: "C:\\Users\\me\\agent.exe",
              ...options.signInState,
            };
          if (method === "installHarness" || method === "readInstall") {
            if (options.failInstall) throw new HarnessWorkerError(options.failInstall);
            return {
              jobId: installId,
              harness: "claude",
              action: "update",
              status: "running",
              output: "> claude update\n",
              cursor: 16,
              command: "C:\\bin\\claude.exe",
              ...options.installState,
            };
          }
          if (method === "listModels")
            return {
              harness: "codex",
              status: "ready",
              models: [{ id: "gpt-native", name: "Native GPT", credentials: "must-not-cross-ipc" }],
              stderr: "must-not-cross-ipc",
            };
          if (method === "scanSkillPackages" && options.skillPackages)
            return options.skillPackages();
          if (method === "saveSkill") {
            // SAFETY: the controller validates the renderer input or supplies a first-party manifest skill.
            const { skill } = value as {
              skill: { id: string; name: string; description: string; content: string };
            };
            if (skill.id === options.failMarketplaceSkill) throw new Error("Disk write failed.");
            marketplaceSkills.set(skill.id, skill);
          }
          if (method === "scanConfiguration") {
            await beforeScan?.();
            return {
              organizationId: "org-1",
              agentId: "agent-1",
              harness: "codex",
              skills: [...marketplaceSkills.values()],
            };
          }
          return method === "inspect"
            ? [
                {
                  harness: "codex",
                  executable: "secret-path",
                  available: true,
                  docsUrl: "https://developers.openai.com/codex/cli",
                },
              ]
            : undefined;
        },
        dispose: () => {
          disposed++;
        },
      };
    },
  });
  return {
    controller,
    calls,
    mcpServers,
    workspaces,
    directories,
    authChanges,
    skillsChanges,
    marketplaceSkills,
    exaInstalls,
    authChanged: (harness: HarnessKind) => authChanged?.(harness),
    setSession: (value: typeof session) => {
      session = value;
      authority.invalidate();
    },
    setAgents: (value: AgentConfiguration[]) => {
      agents = value;
      authority.invalidateCatalog();
    },
    catalogRequests: () => catalogRequests,
    requests: () => [...requests],
    disposed: () => disposed,
    revokeMembership: () => {
      membership = false;
      authority.invalidate();
    },
    setOutage: (value: typeof outage) => {
      outage = value;
      authority.invalidate();
    },
    failCatalog: (value: boolean) => {
      catalogFails = value;
      authority.invalidate();
    },
    localTools: () => localTools,
  };
}
