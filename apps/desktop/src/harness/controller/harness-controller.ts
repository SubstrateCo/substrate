import { harnessConfiguration, turnContextSchema } from "@substrate/contracts/agent-tools";
import {
  localToolRequest,
  workspaceApiResult,
  type LocalToolProxy,
  type WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { AgentCatalog } from "@substrate/contracts/agents";
import {
  marketplaceTemplate,
  marketplaceContentHash,
} from "@substrate/contracts/agents/marketplace";
import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import {
  harnessIdSchema,
  harnessInspectionSchema,
  harnessInstallStateSchema,
  harnessLocalConfigurationSchema,
  harnessModelCatalogSchema,
  harnessNativeConfigurationSchema,
  harnessSessionRefSchema,
  harnessSignInStateSchema,
  commandSchema,
  skillPackagesSchema,
  skillSourcePreviewSchema,
  type HarnessCommand,
  type HarnessCommandResult,
  type HarnessErrorCode,
  type HarnessKind,
} from "@substrate/contracts/harness-runtime";
import {
  harnessMethods,
  installHarnessMethods,
  localHarnessMethods,
  rendererInstallSchemas,
  rendererLocalSchemas,
  rendererSignInSchemas,
  signInHarnessMethods,
} from "@substrate/contracts/harness/ipc";
import type {
  HarnessAPI,
  HarnessAuthChange,
  HarnessSkillsChange,
  HarnessMethod,
} from "@substrate/contracts/harness/ipc";
import { workspaceDirectory } from "@substrate/harness-runtime/paths";
import { nextSkillUpdateAt } from "@substrate/harness-runtime/skill-updates";

import {
  DesktopSessionAuthority,
  HarnessAccessDenied,
} from "../../session/desktop-session-authority.ts";
import { createMcpApiProxy } from "../mcp/mcp-api-proxy.ts";
import { HarnessWorkerError, type HarnessWorker } from "../worker/protocol.ts";
import {
  AgentNotHomedHere,
  homedAgentsByOrganization,
  prepareLocalInput,
  requireHomedHere,
  type LocalMcpServers,
  type LocalWorkspaces,
} from "./local-configuration.ts";
import { join } from "node:path";
import { z } from "zod";

const methodSchema = z.enum(harnessMethods);
const localMethodSchema = z.enum(localHarnessMethods);
const signInMethodSchema = z.enum(signInHarnessMethods);
const installMethodSchema = z.enum(installHarnessMethods);
const interruptReceiptSchema = z.object({ stillQueuedInputIds: z.array(z.string()).optional() });

class CommandFailure extends Error {}

class WorkspaceRejected extends Error {
  constructor(message = "This folder can't be used as a working folder.") {
    super(message);
  }
}

export class HarnessCommandError extends Error {
  readonly code: HarnessErrorCode;
  constructor(code: HarnessErrorCode, message = "Harness command failed.") {
    super(message);
    this.name = "HarnessCommandError";
    this.code = code;
  }
}

type Authorization = Awaited<ReturnType<DesktopSessionAuthority["verify"]>>;
type HarnessResult<M extends HarnessMethod> = Awaited<ReturnType<HarnessAPI[M]>>;

const ignore = () => {};
/**
 * The skill state changes only through the skill methods here, which scan again at once. Files
 * changed outside Substrate are read again within this time.
 */
const skillScanBackstopMs = 60 * 60_000;

export function createHarnessController(options: {
  backend: string;
  accountsDirectory: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  authority: DesktopSessionAuthority;
  localToolHandler?: LocalToolProxy;
  mcpServers: LocalMcpServers;
  workspaces: LocalWorkspaces;
  pickWorkspace: () => Promise<string | null>;
  onResult?: Parameters<typeof createMcpApiProxy>[0]["onResult"];
  approval?: Parameters<typeof createMcpApiProxy>[0]["approval"];
  onAuthChange?: (change: HarnessAuthChange) => void;
  /** A skill package method or a scheduled skill update ran for the agent. */
  onSkillsChange?: (change: HarnessSkillsChange) => void;
  createWorker: (
    accountDirectory: string,
    proxy: WorkspaceApiProxy,
    localTools: LocalToolProxy,
    onAuthChange: (harness: HarnessKind) => void,
  ) => HarnessWorker;
}) {
  const authority = options.authority;
  let worker: HarnessWorker | undefined;
  let identity: string | undefined;
  let generation = 0;
  let queue = Promise.resolve();
  let syncing: Promise<HarnessResult<"synchronize">> | undefined;
  /** Organizations the worker is configured for: each has agents homed here. */
  const configured = new Set<string>();
  let updateTimer: ReturnType<typeof setInterval> | undefined;
  let updatesRunning = false;
  /** When each home agent's skill packages are next read for a scheduled update. */
  const nextSkillScan = new Map<string, number>();
  const localToolHandler = options.localToolHandler;
  authority.onChange(() => {
    syncing = undefined;
  });

  function disconnect() {
    if (updateTimer) clearInterval(updateTimer);
    updateTimer = undefined;
    generation++;
    syncing = undefined;
    worker?.dispose();
    worker = undefined;
    identity = undefined;
    configured.clear();
    nextSkillScan.clear();
  }

  function capture() {
    const current = generation;
    return {
      current,
      assertCurrent(expected?: string) {
        if (current !== generation || (expected !== undefined && identity !== expected))
          throw new Error("Session changed.");
      },
    };
  }

  function authorized(): Promise<Authorization> {
    const session = capture();
    return authority.verify().then((auth) => {
      session.assertCurrent();
      if (identity && identity !== auth.identity) throw new HarnessAccessDenied("Account changed.");
      return auth;
    });
  }

  function localTools(current: number): LocalToolProxy {
    return async (raw) => {
      if (current !== generation || !localToolHandler)
        throw new Error("Local tools are unavailable.");
      const request = localToolRequest.parse(raw);
      mcpTools[request.tool].input.parse(request.input);
      return workspaceApiResult.parse(await localToolHandler(request));
    };
  }

  /** The agent's organization, which may differ from the active one. */
  async function requireAgent(agentId: string) {
    return requireHomedHere(await authority.catalog(), agentId).organizationId;
  }

  async function runLocal(
    target: HarnessWorker,
    method: z.infer<typeof localMethodSchema>,
    value: IpcValue,
    auth: Authorization,
  ) {
    switch (method) {
      case "prepareMarketplace": {
        const { agentId } = rendererLocalSchemas.prepareMarketplace.parse(value);
        const catalog = await authority.catalog();
        const agent = requireHomedHere(catalog, agentId);
        if (agent.organizationId !== auth.organizationId)
          throw new HarnessAccessDenied("Open the agent's workspace to finish setup.");
        const installed = agent.marketplace;
        const content = installed && marketplaceTemplate(installed.templateId, installed.version);
        if (!installed || !content)
          throw new Error(
            "This template version is not supported by this desktop. Update Substrate.",
          );
        const contentHash = await marketplaceContentHash(content);
        if (installed.contentHash && installed.contentHash !== contentHash)
          throw new Error(
            "This desktop's package differs from the installed baseline. Update Substrate.",
          );
        const scope = { organizationId: agent.organizationId, agentId, harness: agent.harness };
        if (!installed.prepared) {
          if (agent.enabled) throw new Error("Pause this agent before finishing setup.");
          const models = harnessModelCatalogSchema.parse(await target.request("listModels", scope));
          if (models.status !== "ready" || !models.models.some((model) => model.id === agent.model))
            throw new Error(
              "The selected model is unavailable. Check its subscription in agent settings, then retry setup.",
            );
          // Reconfigure from authoritative settings. The renderer supplies no paths or content.
          await target.request(
            "configure",
            harnessConfiguration({
              organizationId: agent.organizationId,
              agents: homedAgentsByOrganization(catalog).get(agent.organizationId) ?? [],
              enabledApps: (await authority.appSettings(agent.organizationId)).enabledApps,
            }),
          );
          await target.request("resetDefaults", scope);
          const scanned = harnessNativeConfigurationSchema.parse(
            await target.request("scanConfiguration", scope),
          );
          for (const skill of content.skills) {
            // A retry must not replace a custom edit made after a partial install.
            if (scanned.skills.some((entry) => entry.id === skill.id)) continue;
            await target.request("saveSkill", { ...scope, skill });
          }
          const checked = harnessNativeConfigurationSchema.parse(
            await target.request("scanConfiguration", scope),
          );
          if (
            content.skills.some((skill) => !checked.skills.some((entry) => entry.id === skill.id))
          )
            throw new Error("Some included skills were not written. Retry setup.");
          await authority.confirm(auth);
          const receipt = await options.fetchAPI(
            `${options.backend}/api/v1/agents/marketplace/prepare`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ id: agentId, version: content.version, contentHash }),
            },
          );
          if (!receipt.ok) throw new Error("Couldn’t confirm setup with the server. Retry setup.");
          z.object({ success: z.literal(true) }).parse(await receipt.json());
          authority.invalidateCatalog();
          options.onSkillsChange?.({ organizationId: agent.organizationId, agentId });
        }
        // Optional research connectivity must never gate source-only chat.
        if (content.exa) {
          if (!options.mcpServers.installExa)
            throw new Error("Exa setup is unavailable. Supplied-source analysis is ready.");
          await options.mcpServers.installExa(agent.organizationId, agentId);
        }
        return;
      }
      case "scanSkillPackages":
      case "previewSkillSource":
      case "installSkillPackage":
      case "removeSkillPackage":
      case "updateSkillPackages":
      case "setSkillUpdateFrequency": {
        const input = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(input.agentId);
        const changes = method !== "scanSkillPackages" && method !== "previewSkillSource";
        const result = await target.request(method, { ...input, organizationId }).finally(() => {
          if (!changes) return;
          // A change, or a failed one, leaves the state unknown: the next tick reads it again,
          // and the renderer's skill views read it again too.
          nextSkillScan.delete(input.agentId);
          options.onSkillsChange?.({ organizationId, agentId: input.agentId });
        });
        if (method === "scanSkillPackages") return skillPackagesSchema.parse(result);
        if (method === "previewSkillSource") return skillSourcePreviewSchema.parse(result);
        return;
      }
      case "chooseWorkspace": {
        const { agentId } = rendererLocalSchemas.chooseWorkspace.parse(value);
        const organizationId = await requireAgent(agentId);
        const chosen = await options.pickWorkspace();
        if (chosen === null) return;
        const accountDirectory = join(options.accountsDirectory, auth.accountKey);
        let path: string;
        try {
          path = await workspaceDirectory(accountDirectory, chosen);
        } catch (error) {
          throw new WorkspaceRejected(error instanceof Error ? error.message : undefined);
        }
        return options.workspaces.set(organizationId, agentId, path);
      }
      case "clearWorkspace": {
        const { agentId } = rendererLocalSchemas.clearWorkspace.parse(value);
        const organizationId = await requireAgent(agentId);
        return options.workspaces.set(organizationId, agentId, null);
      }

      case "scanConfiguration": {
        const parsed = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(parsed.agentId);
        const input = prepareLocalInput(method, value, organizationId);
        const native = harnessNativeConfigurationSchema.parse(await target.request(method, input));
        return harnessLocalConfigurationSchema.parse({
          ...native,
          mcpServers: await options.mcpServers.forAgent(organizationId, input.agentId),
          workspace: await options.workspaces.get(organizationId, input.agentId),
        });
      }
      case "listModels": {
        const { agentId } = rendererLocalSchemas[method].parse(value);
        const agent = agentId
          ? (await authority.catalog()).agents.find((entry) => entry.id === agentId)
          : undefined;
        const input = prepareLocalInput(
          method,
          value,
          agent?.organizationId ?? auth.organizationId,
        );
        const catalog = harnessModelCatalogSchema.parse(await target.request(method, input));
        if (catalog.harness !== input.harness) throw new Error("Invalid model catalog.");
        return catalog;
      }
      case "saveSkill": {
        const { agentId } = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(agentId);
        return target.request(method, prepareLocalInput(method, value, organizationId));
      }
      case "deleteSkill":
      case "resetDefaults": {
        const { agentId } = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(agentId);
        return target.request(method, prepareLocalInput(method, value, organizationId));
      }
    }
  }

  async function runSignIn(
    target: HarnessWorker,
    method: z.infer<typeof signInMethodSchema>,
    value: IpcValue,
  ) {
    switch (method) {
      case "signIn": {
        const input = rendererSignInSchemas.signIn.parse(value);
        const state = harnessSignInStateSchema.parse(await target.request(method, input));
        if (state.harness !== input.harness) throw new Error("Invalid sign-in state.");
        return state;
      }
      case "readSignIn": {
        const input = rendererSignInSchemas.readSignIn.parse(value);
        const state = harnessSignInStateSchema.parse(await target.request(method, input));
        if (state.loginId !== input.loginId) throw new Error("Invalid sign-in state.");
        return state;
      }
      case "sendSignInInput":
        await target.request(method, rendererSignInSchemas.sendSignInInput.parse(value));
        return;
      case "cancelSignIn":
        await target.request(method, rendererSignInSchemas.cancelSignIn.parse(value));
        return;
      case "signOut":
        await target.request(method, rendererSignInSchemas.signOut.parse(value));
        return;
    }
  }

  async function runInstall(
    target: HarnessWorker,
    method: z.infer<typeof installMethodSchema>,
    value: IpcValue,
  ) {
    switch (method) {
      case "installHarness": {
        const input = rendererInstallSchemas.installHarness.parse(value);
        const state = harnessInstallStateSchema.parse(await target.request(method, input));
        if (state.harness !== input.harness) throw new Error("Invalid install state.");
        return state;
      }
      case "readInstall": {
        const input = rendererInstallSchemas.readInstall.parse(value);
        const state = harnessInstallStateSchema.parse(await target.request(method, input));
        if (state.jobId !== input.jobId) throw new Error("Invalid install state.");
        return state;
      }
      case "cancelInstall":
        await target.request(method, rendererInstallSchemas.cancelInstall.parse(value));
        return;
    }
  }

  async function perform(method: HarnessMethod, value?: IpcValue) {
    const session = capture();
    try {
      const auth = await authority.verify();
      session.assertCurrent();
      if (identity && identity !== auth.identity) disconnect();
      if (method === "synchronize") {
        const sync = capture();
        // Each organization with agents homed here, and the active one, which the window shows.
        const homed = homedAgentsByOrganization(await authority.catalog());
        if (!homed.has(auth.organizationId)) homed.set(auth.organizationId, []);
        const configurations = await Promise.all(
          [...homed].map(async ([organizationId, agents]) =>
            harnessConfiguration({
              agents,
              enabledApps: (await authority.appSettings(organizationId)).enabledApps,
              organizationId,
            }),
          ),
        );
        // An organization without agents here any more closes its sessions and stops serving.
        const retired = [...configured].filter((organizationId) => !homed.has(organizationId));
        for (const organizationId of retired)
          configurations.push(harnessConfiguration({ agents: [], organizationId }));
        await authority.confirm(auth);
        sync.assertCurrent();
        worker ??= options.createWorker(
          join(options.accountsDirectory, auth.accountKey),
          createMcpApiProxy({
            backend: options.backend,
            fetchAPI: options.fetchAPI,
            isActive: () => sync.current === generation,
            onResult: options.onResult,
            approval: options.approval,
          }),
          localTools(sync.current),
          (harness) => {
            if (sync.current === generation && identity === auth.identity)
              options.onAuthChange?.({ organizationId: auth.organizationId, harness });
          },
        );
        identity = auth.identity;
        for (const configuration of configurations) {
          await worker.request("configure", configuration);
          sync.assertCurrent(auth.identity);
          if (retired.includes(configuration.organizationId))
            configured.delete(configuration.organizationId);
          else configured.add(configuration.organizationId);
        }
        if (!updateTimer) {
          updateTimer = setInterval(() => void scheduledUpdates(), 60_000);
          updateTimer.unref();
        }
        return { connected: true, organizationId: auth.organizationId };
      }
      const signInMethod = signInMethodSchema.safeParse(method);
      if (signInMethod.success) {
        if (!worker || identity !== auth.identity) throw new Error("Organization unavailable.");
        const local = capture();
        const result = await runSignIn(worker, signInMethod.data, value);
        local.assertCurrent(auth.identity);
        return result;
      }
      const installMethod = installMethodSchema.safeParse(method);
      if (installMethod.success) {
        if (!worker || identity !== auth.identity) throw new Error("Organization unavailable.");
        const local = capture();
        const result = await runInstall(worker, installMethod.data, value);
        local.assertCurrent(auth.identity);
        return result;
      }
      const localMethod = localMethodSchema.safeParse(method);
      if (localMethod.success) {
        if (!worker || identity !== auth.identity) throw new Error("Organization unavailable.");
        const local = capture();
        const result = await runLocal(worker, localMethod.data, value, auth);
        local.assertCurrent(auth.identity);
        return result;
      }
      if (!worker || identity !== auth.identity) return { connected: false };
      const inspection = capture();
      const result = await worker.request("inspect").catch((cause: unknown) => {
        if (cause instanceof HarnessWorkerError && cause.code === "worker-stopped") throw cause;
        throw new CommandFailure();
      });
      inspection.assertCurrent(auth.identity);
      return {
        connected: true,
        organizationId: auth.organizationId,
        harnesses: z.array(harnessInspectionSchema).parse(result),
      };
    } catch (error) {
      if (error instanceof CommandFailure) throw new Error("Harness command failed.");
      if (error instanceof AgentNotHomedHere)
        throw new HarnessCommandError("agent-not-home", error.message);
      if (error instanceof WorkspaceRejected)
        throw new HarnessCommandError("invalid-workspace", error.message);
      if (error instanceof HarnessWorkerError && error.code === "harness-busy")
        throw new HarnessCommandError(
          "harness-busy",
          "Sessions of this harness are open. Finish or close them, then try again.",
        );
      if (
        error instanceof HarnessAccessDenied ||
        (error instanceof HarnessWorkerError && error.code === "worker-stopped")
      )
        disconnect();
      throw new HarnessCommandError(
        "harness-unavailable",
        "Harness unavailable. Verify your session and synchronize again.",
      );
    }
  }

  /** Home agents whose skill packages are due for a scheduled update, read from local files. */
  async function dueForUpdates(target: HarnessWorker, catalog: AgentCatalog) {
    const now = Date.now();
    const due: AgentCatalog["agents"] = [];
    for (const agent of catalog.agents) {
      if (
        !agent.enabled ||
        !catalog.runSettings.some(
          (setting) => setting.agentId === agent.id && setting.homeDevice?.current,
        ) ||
        (nextSkillScan.get(agent.id) ?? 0) > now
      )
        continue;
      const packages = await target
        .request("scanSkillPackages", {
          organizationId: agent.organizationId,
          agentId: agent.id,
          harness: agent.harness,
        })
        .then((result) => skillPackagesSchema.parse(result))
        // An unreadable state leaves the decision to the update itself.
        .catch(() => undefined);
      const next = packages?.skills.length ? nextSkillUpdateAt(packages.updates) : null;
      if (!packages || (next !== null && next <= now)) {
        // Scan again on the next tick: the update changes the state, or a busy agent retries.
        nextSkillScan.delete(agent.id);
        due.push(agent);
      } else nextSkillScan.set(agent.id, Math.min(next ?? Infinity, now + skillScanBackstopMs));
    }
    return due;
  }

  async function scheduledUpdates() {
    if (updatesRunning || !worker) return;
    updatesRunning = true;
    try {
      const session = capture();
      // Updates are due daily at most: verify the session only when one is due.
      const due = await dueForUpdates(worker, await authority.catalog());
      if (!due.length) return;
      const auth = await authority.verify();
      session.assertCurrent(auth.identity);
      for (const agent of due) {
        // perform rechecks identity and home ownership. Busy agents retry on the next tick.
        await perform("updateSkillPackages", {
          agentId: agent.id,
          harness: agent.harness,
          scheduled: true,
        }).catch(() => {});
        session.assertCurrent(auth.identity);
      }
    } catch {
      // Offline, signed out, or switched account: no maintenance until authorization returns.
    } finally {
      updatesRunning = false;
    }
  }

  /** The connected worker for the verified organization, or a command error. */
  async function connected(organizationId?: string) {
    let auth: Authorization;
    try {
      auth = await authorized();
    } catch (error) {
      if (error instanceof HarnessAccessDenied) disconnect();
      throw new HarnessCommandError(
        "harness-unavailable",
        "Harness unavailable. Verify your session and synchronize again.",
      );
    }
    if (!worker || identity !== auth.identity) throw new HarnessCommandError("not-connected");
    if (organizationId !== undefined && !configured.has(organizationId))
      throw new HarnessCommandError("organization-unavailable");
    return { auth, worker, current: generation };
  }

  async function request<T>(target: Awaited<ReturnType<typeof connected>>, run: () => Promise<T>) {
    const result = await run().catch((cause: unknown) => {
      const code = cause instanceof HarnessWorkerError ? cause.code : "harness-error";
      if (code === "worker-stopped" && target.worker === worker) disconnect();
      throw new HarnessCommandError(code);
    });
    if (target.current !== generation || target.worker !== worker)
      throw new HarnessCommandError("session-changed");
    return result;
  }

  return {
    disconnect,
    async closeSessions() {
      if (!worker) return;
      await authority.verify();
      for (const organizationId of configured)
        await worker.request("closeOrganization", organizationId);
    },
    run<M extends HarnessMethod>(method: M, value?: IpcValue): Promise<HarnessResult<M>> {
      const parsed = methodSchema.safeParse(method);
      if (
        !parsed.success ||
        ((parsed.data === "status" || parsed.data === "synchronize") && value !== undefined)
      )
        return Promise.reject(new Error("Invalid harness operation."));
      if (parsed.data === "synchronize" && syncing) {
        // SAFETY: M is "synchronize", and syncing holds the result of a synchronize run.
        return syncing as Promise<HarnessResult<M>>;
      }
      // SAFETY: perform() returns the contract's output shape for each method; the bridge parses it again.
      const result = queue.then(() => perform(parsed.data, value)) as Promise<HarnessResult<M>>;
      if (
        parsed.data !== "listModels" &&
        !signInMethodSchema.safeParse(parsed.data).success &&
        !installMethodSchema.safeParse(parsed.data).success
      )
        queue = result.then(ignore, ignore);
      if (parsed.data === "synchronize") {
        // SAFETY: this run is a synchronize run.
        syncing = result as Promise<HarnessResult<"synchronize">>;
        const clear = () => {
          if (syncing === result) syncing = undefined;
        };
        result.then(clear, clear);
      }
      return result;
    },
    async execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>> {
      let parsed: HarnessCommand;
      try {
        parsed = commandSchema.parse(command);
        if (parsed.type === "turn") turnContextSchema.parse(parsed.context);
      } catch {
        throw new HarnessCommandError("invalid-command");
      }
      const target = await connected(parsed.organizationId);
      const result = await request(target, () => target.worker.request("execute", parsed));
      if (parsed.type === "open") {
        // SAFETY: an open command's result is the session ref parsed here.
        return harnessSessionRefSchema.parse(result) as HarnessCommandResult<C>;
      }
      if (parsed.type === "interrupt") {
        // SAFETY: an interrupt command's result is the receipt parsed here.
        return interruptReceiptSchema.parse(result ?? {}) as HarnessCommandResult<C>;
      }
      // SAFETY: every other command resolves to void.
      return undefined as HarnessCommandResult<C>;
    },
    async closeOrganization(organizationId: string): Promise<void> {
      const id = harnessIdSchema.parse(organizationId);
      const target = await connected();
      await request(target, () => target.worker.request("closeOrganization", id));
    },
    refreshAuthority() {
      authority.invalidate();
    },
  };
}
