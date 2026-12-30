import type { LocalToolProxy } from "@substrate/contracts/agent-tools/mcp";
import { defaultExecutionLimits, type AgentConfiguration } from "@substrate/contracts/agents";
import type {
  HarnessErrorCode,
  HarnessMcpServer,
  HarnessInstallState,
  HarnessSignInState,
  HarnessKind,
  LocalQuota,
  SkillPackages,
} from "@substrate/contracts/harness-runtime";
import { harnessConfigurationSchema } from "@substrate/contracts/harness-runtime";
import type { HarnessChange, HarnessSkillsChange } from "@substrate/contracts/harness/ipc";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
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
  kind: "harness",
  id: "agent-1",
  name: "Agent",
  instructions: "",
  harness: "codex",
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  isDefault: false,
  maxConcurrentTurns: 3,
  executionLimits: defaultExecutionLimits,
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
    organizationListStatus?: number;
    homedElsewhere?: string[];
    failExecute?: HarnessErrorCode;
    failConfigure?: HarnessErrorCode;
    holdConfigure?: () => Promise<void>;
    holdExecute?: () => Promise<void>;
    localToolHandler?: LocalToolProxy;
    signInState?: Partial<HarnessSignInState>;
    quota?: LocalQuota;
    installState?: Partial<HarnessInstallState>;
    failInstall?: HarnessErrorCode;
    accountsDirectory?: string;
    pickedWorkspace?: string | null;
    pickWorkspace?: () => Promise<string | null>;
    skillPackages?: () => SkillPackages | Promise<SkillPackages>;
    diagnostic?: DiagnosticLog;
  } = {},
) {
  let session = {
    user: { id: "user-1", emailVerified: true },
    session: { activeOrganizationId: "org-1" },
  };
  let agents = options.agents ?? [];
  const requests: string[] = [];
  const calls: { method: string; value?: unknown }[] = [];
  const directories: string[] = [];
  let disposed = 0;
  let membership = true;
  let outage: "network" | "server" | undefined;
  let catalogFails = false;
  let failConfigure = options.failConfigure;
  let failConfigureOrganization: string | undefined;
  const appSettingsStatuses = new Map<string, number>();
  let localTools: LocalToolProxy | undefined;
  let authChanged: ((harness: HarnessKind) => void) | undefined;
  let statusChanged: ((harness: HarnessKind) => void) | undefined;
  const authChanges: HarnessChange[] = [];
  const statusChanges: HarnessChange[] = [];
  const skillsChanges: HarnessSkillsChange[] = [];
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
      if (new URL(url).pathname === "/api/auth/organization/list")
        return new Response(null, { status: options.organizationListStatus ?? 503 });
      if (new URL(url).pathname === "/api/v1/organizations/host/apps") {
        const status = appSettingsStatuses.get(new URL(url).searchParams.get("organizationId")!);
        if (status)
          return Response.json(
            {
              success: false,
              error: { code: status === 402 ? "BILLING_REQUIRED" : "UNAVAILABLE" },
            },
            { status },
          );
        return Response.json({
          success: true,
          data: {
            organizationId: new URL(url).searchParams.get("organizationId"),
            enabledApps: ["messages", "agents"],
          },
        });
      }
      requests.push("catalog");
      if (catalogFails) return new Response("Bad gateway", { status: 502 });
      return Response.json({
        success: true,
        data: {
          agents,
          organizations: [
            { id: "org-1", name: "Acme" },
            { id: "org-2", name: "Other workspace" },
          ],
          runSettings: agents.map((agent) => ({
            agentId: agent.id,
            homeDevice: {
              id: "device-1",
              name: "Desktop",
              online: true,
              current: !options.homedElsewhere?.includes(agent.id),
              backgroundPaused: false,
              oneTaskAtATime: false,
            },
            proactiveEnabled: true,
          })),
          serverUrl: "https://api.example.test",
        },
      });
    },
  };
  const authority = new DesktopSessionAuthority(connection);
  const mcpServers = new Map<string, HarnessMcpServer[]>([["org-1/agent-1", storedMcpServers]]);
  const workspaces = new Map<string, string>();
  const controller = createHarnessController({
    ...connection,
    diagnostic: options.diagnostic,
    authority,
    onResult: () => {},
    onAuthChange: (change) => authChanges.push(change),
    onStatusChange: (change) => statusChanges.push(change),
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
    pickWorkspace: options.pickWorkspace ?? (async () => options.pickedWorkspace ?? null),
    localToolHandler: options.localToolHandler,
    mcpServers: {
      forAgent: async (organizationId, agentId) =>
        mcpServers.get(`${organizationId}/${agentId}`) ?? [],
    },
    createWorker: (directory, _proxy, local, onAuthChange, onStatusChange) => {
      authChanged = onAuthChange;
      statusChanged = onStatusChange;
      directories.push(directory);
      localTools = local;
      return {
        request: async (method, ...[value]) => {
          calls.push({ method, value });
          if (method === "configure" && options.holdConfigure) await options.holdConfigure();
          if (method === "configure" && failConfigure) {
            const configuration = harnessConfigurationSchema.parse(value);
            if (
              !failConfigureOrganization ||
              (configuration.organizationId === failConfigureOrganization &&
                configuration.agents.length)
            )
              throw new HarnessWorkerError(failConfigure);
          }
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
              hasMore: false,
              outputTruncated: false,
              command: "C:\\bin\\claude.exe",
              ...options.installState,
            };
          }
          if (method === "readQuota")
            return options.quota ? { ...options.quota, stderr: "must-not-cross-ipc" } : null;
          if (method === "listModels")
            return {
              harness: "codex",
              status: "ready",
              models: [{ id: "gpt-native", name: "Native GPT", credentials: "must-not-cross-ipc" }],
              stderr: "must-not-cross-ipc",
            };
          if (method === "scanSkillPackages" && options.skillPackages)
            return options.skillPackages();
          if (method === "scanConfiguration") {
            await beforeScan?.();
            return {
              organizationId: "org-1",
              agentId: "agent-1",
              harness: "codex",
              skills: [],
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
    authority,
    calls,
    workspaces,
    directories,
    authChanges,
    statusChanges,
    skillsChanges,
    authChanged: (harness: HarnessKind) => authChanged?.(harness),
    statusChanged: (harness: HarnessKind) => statusChanged?.(harness),
    setSession: (value: typeof session, reason?: "reconnect") => {
      session = value;
      authority.invalidate(reason);
    },
    setAgents: (value: AgentConfiguration[]) => {
      agents = value;
      authority.invalidateCatalog();
    },
    setAppSettingsStatus: (organizationId: string, status?: number) => {
      if (status === undefined) appSettingsStatuses.delete(organizationId);
      else appSettingsStatuses.set(organizationId, status);
      authority.invalidateCatalog();
    },
    setConfigureFailure: (code?: HarnessErrorCode, organizationId?: string) => {
      failConfigure = code;
      failConfigureOrganization = organizationId;
    },
    requests: () => [...requests],
    disposed: () => disposed,
    revokeMembership: (reason?: "reconnect") => {
      membership = false;
      authority.invalidate(reason);
    },
    setOutage: (value: typeof outage, reason?: "reconnect") => {
      outage = value;
      authority.invalidate(reason);
    },
    failCatalog: (value: boolean) => {
      catalogFails = value;
      authority.invalidate();
    },
    localTools: () => localTools,
  };
}
