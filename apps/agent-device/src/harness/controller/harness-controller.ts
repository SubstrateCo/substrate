import { harnessConfiguration, toolBindingSchema } from "@substrate/contracts/agent-tools";
import type { ManagedGatewayPort } from "@substrate/contracts/agent-tools/gateway";
import {
  workspaceApiResult,
  type LocalToolProxy,
  type WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import { localToolCall, mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { HarnessCatalog } from "@substrate/contracts/agents";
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
  harnessSessionInspectionSchema,
  interruptReceiptSchema,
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
  methods,
  rendererInstallSchemas,
  rendererLocalSchemas,
  rendererSignInSchemas,
  signInHarnessMethods,
} from "@substrate/contracts/harness/ipc";
import type {
  HarnessAPI,
  HarnessChange,
  HarnessSkillsChange,
  HarnessMethod,
} from "@substrate/contracts/harness/ipc";
import type { PreviewCapture } from "@substrate/contracts/interfaces";
import { workspaceDirectory } from "@substrate/harness-runtime/paths";
import { nextSkillUpdateAt } from "@substrate/harness-runtime/skill-updates";

import { DeviceAuthority, HarnessAccessDenied } from "../../platform/authority.ts";
import { HarnessWorkerError, type HarnessWorker } from "../../worker/protocol.ts";
import { createManagedGatewayProxy } from "../mcp/managed-gateway-proxy.ts";
import { createMcpApiProxy } from "../mcp/mcp-api-proxy.ts";
import {
  AgentNotHomedHere,
  homedAgents,
  homedAgentsByOrganization,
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

type Authorization = Awaited<ReturnType<DeviceAuthority["verify"]>>;
type HarnessResult<M extends HarnessMethod> = Awaited<ReturnType<HarnessAPI[M]>>;

const ignore = () => {};
/**
 * The skill state changes only through the skill methods here, which scan again at once. Files
 * changed outside Substrate are read again within this time.
 */
const skillScanBackstopMs = 60 * 60_000;
const skillUpdateCheckIntervalMs = 60_000;

export function createHarnessController(options: {
  installationId?: string;
  backend: string;
  capturePreview?: PreviewCapture;
  accountsDirectory: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  authority: DeviceAuthority;
  localToolHandler?: LocalToolProxy;
  mcpServers: LocalMcpServers;
  workspaces: LocalWorkspaces;
  pickWorkspace: () => Promise<string | null>;
  onResult: Parameters<typeof createMcpApiProxy>[0]["onResult"];
  approval?: Parameters<typeof createMcpApiProxy>[0]["approval"];
  onAuthChange?: (change: HarnessChange) => void;
  onStatusChange?: (change: HarnessChange) => void;
  /** A skill package method or a scheduled skill update ran for the agent. */
  onSkillsChange?: (change: HarnessSkillsChange) => void;
  createWorker: (
    accountDirectory: string,
    proxy: WorkspaceApiProxy,
    localTools: LocalToolProxy,
    onAuthChange: (harness: HarnessKind) => void,
    onStatusChange: (harness: HarnessKind) => void,
    gateway?: ManagedGatewayPort,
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
  const configurationErrors = new Map<string, HarnessErrorCode>();
  let updateTimer: ReturnType<typeof setInterval> | undefined;
  let updatesRunning = false;
  /** When each home agent's skill packages are next read for a scheduled update. */
  const nextSkillScan = new Map<string, number>();
  let skillRevision = 0;
  let nextSkillSweep = 0;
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
    configurationErrors.clear();
    nextSkillScan.clear();
    nextSkillSweep = 0;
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
      const request = localToolCall.parse(raw);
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
      case "scanSkillPackages":
      case "previewSkillSource":
      case "installSkillPackage":
      case "removeSkillPackage":
      case "updateSkillPackages":
      case "setSkillUpdateFrequency": {
        const input = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(input.agentId);
        const changes = method !== "scanSkillPackages" && method !== "previewSkillSource";
        const scan = capture();
        const revision = skillRevision;
        const result = await target.request(method, { ...input, organizationId }).finally(() => {
          if (!changes || scan.current !== generation) return;
          // A change, or a failed one, leaves the state unknown: the next tick reads it again,
          // and the renderer's skill views read it again too.
          skillRevision++;
          nextSkillScan.delete(input.agentId);
          options.onSkillsChange?.({ organizationId, agentId: input.agentId });
        });
        if (method === "scanSkillPackages") {
          scan.assertCurrent(auth.identity);
          const packages = skillPackagesSchema.parse(result);
          if (revision === skillRevision) rememberSkillScan(input.agentId, packages);
          return packages;
        }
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
        const input = { ...parsed, organizationId };
        const native = harnessNativeConfigurationSchema.parse(await target.request(method, input));
        return harnessLocalConfigurationSchema.parse({
          ...native,
          mcpServers: await options.mcpServers.forAgent(organizationId, input.agentId),
          workspace: await options.workspaces.get(organizationId, input.agentId),
        });
      }
      case "listModels": {
        const parsed = rendererLocalSchemas[method].parse(value);
        const agent = parsed.agentId
          ? (await authority.catalog()).agents.find((entry) => entry.id === parsed.agentId)
          : undefined;
        const input = { ...parsed, organizationId: agent?.organizationId ?? auth.organizationId };
        const catalog = harnessModelCatalogSchema.parse(await target.request(method, input));
        if (catalog.harness !== input.harness) throw new Error("Invalid model catalog.");
        return catalog;
      }
      case "readQuota": {
        const { harness } = rendererLocalSchemas[method].parse(value);
        const result = await target.request(method, {
          harness,
          organizationId: auth.organizationId,
        });
        return methods.readQuota.output.parse(result);
      }
      case "saveSkill": {
        const { harness, agentId, ...skill } = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(agentId);
        return target.request(method, {
          organizationId,
          agentId,
          harness,
          skill: { ...skill, id: harnessIdSchema.parse(skill.id ?? skill.name) },
        });
      }
      case "deleteSkill":
      case "resetDefaults": {
        const input = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(input.agentId);
        return target.request(method, { ...input, organizationId });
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
        break;
      case "cancelSignIn":
        await target.request(method, rendererSignInSchemas.cancelSignIn.parse(value));
        break;
      case "signOut":
        await target.request(method, rendererSignInSchemas.signOut.parse(value));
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
    }
  }

  function broadcastHarnessChange(
    sync: ReturnType<typeof capture>,
    auth: Authorization,
    notify: ((change: HarnessChange) => void) | undefined,
  ) {
    return (harness: HarnessKind) => {
      if (sync.current !== generation || identity !== auth.identity) return;
      for (const organizationId of configured.size ? configured : [auth.organizationId])
        notify?.({ organizationId, harness });
    };
  }

  async function runWorkerMethod<T>(
    auth: Authorization,
    run: (target: HarnessWorker) => Promise<T>,
  ) {
    if (!worker || identity !== auth.identity) throw new Error("Organization unavailable.");
    const local = capture();
    const result = await run(worker);
    local.assertCurrent(auth.identity);
    return result;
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
        const catalog = await authority.catalog();
        const homed = homedAgentsByOrganization(catalog);
        if (!homed.has(auth.organizationId)) homed.set(auth.organizationId, []);
        const organizationNames = new Map(catalog.organizations.map(({ id, name }) => [id, name]));
        let fallbackNames: ReturnType<DeviceAuthority["organizationNames"]> | undefined;
        const resolved = await Promise.all(
          [...homed].map(async ([organizationId, agents]) => {
            try {
              const settings = await authority.appSettings(organizationId);
              let organizationName = organizationNames.get(organizationId);
              if (agents.length && !organizationName) {
                fallbackNames ??= authority.organizationNames();
                const names = await fallbackNames;
                organizationName = names.find(({ id }) => id === organizationId)?.name;
                if (!organizationName) throw new Error("Agent workspace name unavailable.");
              }
              return harnessConfiguration({
                agents,
                enabledApps: settings.enabledApps,
                organizationId,
                organizationName,
              });
            } catch (error) {
              if (error instanceof HarnessAccessDenied) throw error;
              console.warn("Harness workspace configuration unavailable.", {
                organizationId,
                error,
              });
              return undefined;
            }
          }),
        );
        const configurations = resolved.filter((configuration) => configuration !== undefined);
        const available = new Set(configurations.map(({ organizationId }) => organizationId));
        // Removed or inaccessible organizations close their sessions before healthy ones refresh.
        const retired = [...configured].filter((organizationId) => !available.has(organizationId));
        await authority.confirm(auth);
        sync.assertCurrent();
        worker ??= options.createWorker(
          join(options.accountsDirectory, auth.accountKey),
          createMcpApiProxy({
            capturePreview: options.capturePreview,
            backend: options.backend,
            fetchAPI: options.fetchAPI,
            isActive: () => sync.current === generation,
            onResult: options.onResult,
            approval: options.approval,
          }),
          localTools(sync.current),
          broadcastHarnessChange(sync, auth, options.onAuthChange),
          broadcastHarnessChange(sync, auth, options.onStatusChange),
          options.installationId
            ? createManagedGatewayProxy({
                backend: options.backend,
                installationId: options.installationId,
                isActive: () => sync.current === generation,
                confirmAccount: () => authority.confirm(auth),
                fetchAPI: options.fetchAPI,
              })
            : undefined,
        );
        identity = auth.identity;
        configurationErrors.clear();
        const target = worker;
        const retire = async (organizationId: string) => {
          configured.delete(organizationId);
          try {
            await target.request("configure", harnessConfiguration({ agents: [], organizationId }));
          } catch (error) {
            // A failed revocation must not leave the worker serving stale workspace access.
            disconnect();
            throw error;
          }
          sync.assertCurrent(auth.identity);
        };
        for (const organizationId of retired) await retire(organizationId);
        let configurationFailure: unknown;
        for (const configuration of configurations) {
          try {
            await target.request("configure", configuration);
          } catch (error) {
            if (
              error instanceof HarnessAccessDenied ||
              (error instanceof HarnessWorkerError && error.code === "worker-stopped")
            )
              throw error;
            sync.assertCurrent(auth.identity);
            console.warn("Harness workspace configuration failed.", {
              organizationId: configuration.organizationId,
              error,
            });
            configurationFailure = error;
            if (error instanceof HarnessWorkerError)
              configurationErrors.set(configuration.organizationId, error.code);
            await retire(configuration.organizationId);
            continue;
          }
          sync.assertCurrent(auth.identity);
          configured.add(configuration.organizationId);
        }
        if (!configured.size && configurationFailure) throw configurationFailure;
        if (!updateTimer) {
          updateTimer = setInterval(() => void scheduledUpdates(), skillUpdateCheckIntervalMs);
          updateTimer.unref();
        }
        return { connected: true, organizationId: auth.organizationId };
      }
      if (!worker || identity !== auth.identity) await perform("synchronize");
      const signInMethod = signInMethodSchema.safeParse(method);
      if (signInMethod.success)
        return await runWorkerMethod(auth, (target) => runSignIn(target, signInMethod.data, value));
      const installMethod = installMethodSchema.safeParse(method);
      if (installMethod.success)
        return await runWorkerMethod(auth, (target) =>
          runInstall(target, installMethod.data, value),
        );
      const localMethod = localMethodSchema.safeParse(method);
      if (localMethod.success)
        return await runWorkerMethod(auth, (target) =>
          runLocal(target, localMethod.data, value, auth),
        );
      if (!worker || identity !== auth.identity) return { connected: false };
      const inspection = capture();
      const result = await worker
        .request("inspect", methods.status.input.parse(value))
        .catch((cause: unknown) => {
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
      if (
        method === "synchronize" &&
        error instanceof HarnessWorkerError &&
        error.code === "invalid-config"
      )
        throw new HarnessCommandError(error.code);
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

  function rememberSkillScan(agentId: string, packages: z.infer<typeof skillPackagesSchema>) {
    const now = Date.now();
    if (nextSkillSweep <= now) nextSkillSweep = now + skillScanBackstopMs;
    const next = packages.skills.length ? nextSkillUpdateAt(packages.updates) : null;
    nextSkillScan.set(agentId, Math.min(next ?? Infinity, nextSkillSweep));
    return next !== null && next <= now;
  }

  /** Home agents whose skill packages are due for a scheduled update, read from local files. */
  async function dueForUpdates(target: HarnessWorker, catalog: HarnessCatalog) {
    const session = capture();
    const now = Date.now();
    // Share one hourly wake even when individual agents were refreshed between sweeps.
    if (nextSkillSweep <= now) nextSkillSweep = now + skillScanBackstopMs;
    const due: HarnessCatalog["agents"] = [];
    for (const agent of homedAgents(catalog)) {
      if (!agent.enabled || (nextSkillScan.get(agent.id) ?? 0) > now) continue;
      const revision = skillRevision;
      const packages = await target
        .request("scanSkillPackages", {
          organizationId: agent.organizationId,
          agentId: agent.id,
          harness: agent.harness,
          scheduled: true,
        })
        .then((result) => skillPackagesSchema.parse(result))
        // An unreadable state leaves the decision to the update itself.
        .catch(() => undefined);
      session.assertCurrent();
      if (revision !== skillRevision) continue;
      if (!packages || rememberSkillScan(agent.id, packages)) {
        // Scan again on the next tick: the update changes the state, or a busy agent retries.
        nextSkillScan.delete(agent.id);
        due.push(agent);
      }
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
      throw new HarnessCommandError(
        configurationErrors.get(organizationId) ?? "organization-unavailable",
      );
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
        (parsed.data === "synchronize" && value !== undefined) ||
        (parsed.data === "status" && !methods.status.input.safeParse(value).success)
      )
        return Promise.reject(new Error("Invalid harness operation."));
      if (parsed.data === "synchronize" && syncing) {
        // SAFETY: M is "synchronize", and syncing holds the result of a synchronize run.
        return syncing as Promise<HarnessResult<M>>;
      }
      const independent = [
        "readInstall",
        "readSignIn",
        "sendSignInInput",
        "cancelSignIn",
        "cancelInstall",
      ].includes(parsed.data);
      // SAFETY: perform() returns the contract's output shape for each method; the bridge parses it again.
      const result = (independent ? Promise.resolve() : queue).then(() =>
        perform(parsed.data, value),
      ) as Promise<HarnessResult<M>>;
      const isDiscovery = parsed.data === "listModels" || parsed.data === "readQuota";
      if (
        !isDiscovery &&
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
        if (parsed.type === "turn") toolBindingSchema.parse(parsed.context);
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
      if (parsed.type === "inspect-session") {
        // SAFETY: this command returns the session inspection parsed here.
        return harnessSessionInspectionSchema.parse(result) as HarnessCommandResult<C>;
      }
      // SAFETY: every other command resolves to void.
      return undefined as HarnessCommandResult<C>;
    },
    async closeOrganization(organizationId: string): Promise<void> {
      const id = harnessIdSchema.parse(organizationId);
      const target = await connected();
      await request(target, () => target.worker.request("closeOrganization", id));
    },
    async resetMcpConnection(input: {
      organizationId: string;
      connectionId: string;
      agentId?: string;
    }): Promise<void> {
      if (!worker || !configured.has(input.organizationId)) return;
      const target = await connected(input.organizationId);
      await request(target, () => target.worker.request("resetMcpConnection", input));
    },
    refreshAuthority() {
      authority.invalidate();
    },
  };
}
