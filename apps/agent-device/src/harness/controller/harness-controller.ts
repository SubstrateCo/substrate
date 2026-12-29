import { toolBindingSchema } from "@substrate/contracts/agent-tools";
import type { ManagedGatewayPort } from "@substrate/contracts/agent-tools/gateway";
import {
  workspaceApiResult,
  type LocalToolProxy,
  type WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import { localToolCall, mcpTools } from "@substrate/contracts/agent-tools/tools";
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

import type { DiagnosticLog } from "../../app/diagnostic-log.ts";
import {
  type Authorization,
  DeviceAuthority,
  HarnessAccessDenied,
} from "../../platform/authority.ts";
import { HarnessWorkerError, type HarnessWorker } from "../../worker/protocol.ts";
import { createManagedGatewayProxy } from "../mcp/managed-gateway-proxy.ts";
import { createMcpApiProxy } from "../mcp/mcp-api-proxy.ts";
import {
  attempt,
  HarnessCommandError,
  type HarnessOperationError,
  operationError,
  runScoped,
  unavailable,
} from "./command-runtime.ts";
import { createHarnessLifetime } from "./harness-lifetime.ts";
import {
  AgentNotHomedHere,
  requireHomedHere,
  type LocalMcpServers,
  type LocalWorkspaces,
} from "./local-configuration.ts";
import { createSkillScans } from "./skill-maintenance.ts";
import { createWorkspaceSync } from "./workspace-sync.ts";
import { Cause, Effect, Fiber, Result, Schedule, Scope, Semaphore } from "effect";
import { join } from "node:path";
import { z } from "zod";

export { HarnessCommandError } from "./command-runtime.ts";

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

type HarnessResult<M extends HarnessMethod> = Awaited<ReturnType<HarnessAPI[M]>>;

const skillUpdateCheckIntervalMs = 60_000;

export function createHarnessController(options: {
  diagnostic?: DiagnosticLog;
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
  const serial = Semaphore.makeUnsafe(1);
  let syncing: ReturnType<typeof perform> | undefined;
  let workspaces = createWorkspaceSync(authority, options.diagnostic);
  let maintenance: Fiber.Fiber<unknown> | undefined;
  let scans = createSkillScans(options.diagnostic);
  const localToolHandler = options.localToolHandler;
  const lifetime = createHarnessLifetime(authority, {
    identity: () => identity,
    resetSync() {
      syncing = undefined;
    },
    resetWorker() {
      maintenance = undefined;
      worker = undefined;
      identity = undefined;
      workspaces = createWorkspaceSync(authority, options.diagnostic);
      scans = createSkillScans(options.diagnostic);
    },
  });
  const { capture, retireWorker, disconnect } = lifetime;

  function localTools(ownsWorker: () => boolean): LocalToolProxy {
    return async (raw) => {
      if (!ownsWorker() || !localToolHandler) throw new Error("Local tools are unavailable.");
      const request = localToolCall.parse(raw);
      mcpTools[request.tool].input.parse(request.input);
      const result = await localToolHandler(request);
      if (!ownsWorker()) throw new Error("Local tools are unavailable.");
      return workspaceApiResult.parse(result);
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
    const session = capture();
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
        await session.assertCurrent(auth.identity);
        const revision = scans.revision;
        const result = await target.request(method, { ...input, organizationId }).finally(() => {
          if (!changes || !session.active()) return;
          // A change, or a failed one, leaves the state unknown: the next tick reads it again,
          // and the renderer's skill views read it again too.
          scans.invalidate(input.agentId);
          options.onSkillsChange?.({ organizationId, agentId: input.agentId });
        });
        if (method === "scanSkillPackages") {
          await session.assertCurrent(auth.identity);
          const packages = skillPackagesSchema.parse(result);
          scans.remember(input.agentId, packages, revision);
          return packages;
        }
        if (method === "previewSkillSource") return skillSourcePreviewSchema.parse(result);
        return;
      }
      case "chooseWorkspace": {
        const { agentId } = rendererLocalSchemas.chooseWorkspace.parse(value);
        const organizationId = await requireAgent(agentId);
        await session.assertCurrent(auth.identity);
        const chosen = await options.pickWorkspace();
        await session.assertCurrent(auth.identity);
        if (chosen === null) return;
        const accountDirectory = join(options.accountsDirectory, auth.accountKey);
        let path: string;
        try {
          path = await workspaceDirectory(accountDirectory, chosen);
        } catch (error) {
          throw new WorkspaceRejected(error instanceof Error ? error.message : undefined);
        }
        await session.assertCurrent(auth.identity);
        return options.workspaces.set(organizationId, agentId, path);
      }
      case "clearWorkspace": {
        const { agentId } = rendererLocalSchemas.clearWorkspace.parse(value);
        const organizationId = await requireAgent(agentId);
        await session.assertCurrent(auth.identity);
        return options.workspaces.set(organizationId, agentId, null);
      }

      case "scanConfiguration": {
        const parsed = rendererLocalSchemas[method].parse(value);
        const organizationId = await requireAgent(parsed.agentId);
        await session.assertCurrent(auth.identity);
        const input = { ...parsed, organizationId };
        const native = harnessNativeConfigurationSchema.parse(await target.request(method, input));
        await session.assertCurrent(auth.identity);
        const mcpServers = await options.mcpServers.forAgent(organizationId, input.agentId);
        await session.assertCurrent(auth.identity);
        return harnessLocalConfigurationSchema.parse({
          ...native,
          mcpServers,
          workspace: await options.workspaces.get(organizationId, input.agentId),
        });
      }
      case "listModels": {
        const parsed = rendererLocalSchemas[method].parse(value);
        const agent = parsed.agentId
          ? (await authority.catalog()).agents.find((entry) => entry.id === parsed.agentId)
          : undefined;
        await session.assertCurrent(auth.identity);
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
        await session.assertCurrent(auth.identity);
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
        await session.assertCurrent(auth.identity);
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
      if (!sync.ownsWorker() || identity !== auth.identity) return;
      const { configured } = workspaces;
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
    await local.assertCurrent(auth.identity);
    return result;
  }

  const synchronize = Effect.fn("Harness.synchronize")(function* (auth: Authorization) {
    const sync = capture();
    const configurations = yield* workspaces.load(auth, sync.ready);
    worker ??= yield* Effect.acquireRelease(
      Effect.try({
        try: () =>
          options.createWorker(
            join(options.accountsDirectory, auth.accountKey),
            createMcpApiProxy({
              capturePreview: options.capturePreview,
              backend: options.backend,
              fetchAPI: options.fetchAPI,
              isActive: sync.ownsWorker,
              onResult: options.onResult,
              approval: options.approval,
            }),
            localTools(sync.ownsWorker),
            broadcastHarnessChange(sync, auth, options.onAuthChange),
            broadcastHarnessChange(sync, auth, options.onStatusChange),
            options.installationId
              ? createManagedGatewayProxy({
                  backend: options.backend,
                  installationId: options.installationId,
                  isActive: sync.ownsWorker,
                  confirmAccount: () => authority.confirm(auth),
                  fetchAPI: options.fetchAPI,
                })
              : undefined,
          ),
        catch: operationError,
      }),
      (target) => Effect.sync(() => target.dispose()),
    ).pipe(Scope.provide(lifetime.resources));
    identity = auth.identity;
    const target = worker;
    yield* workspaces.apply(target, configurations, sync.ready, () => {
      if (target === worker) retireWorker();
    });
    maintenance ??= yield* scheduledUpdates(target).pipe(
      Effect.schedule(Schedule.spaced(skillUpdateCheckIntervalMs)),
      Effect.forkIn(lifetime.resources, { startImmediately: true }),
    );
    return { connected: true, organizationId: auth.organizationId };
  });

  async function dispatch(auth: Authorization, method: HarnessMethod, value?: IpcValue) {
    const signInMethod = signInMethodSchema.safeParse(method);
    if (signInMethod.success)
      return await runWorkerMethod(auth, (target) => runSignIn(target, signInMethod.data, value));
    const installMethod = installMethodSchema.safeParse(method);
    if (installMethod.success)
      return await runWorkerMethod(auth, (target) => runInstall(target, installMethod.data, value));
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
    await inspection.assertCurrent(auth.identity);
    return {
      connected: true,
      organizationId: auth.organizationId,
      harnesses: z.array(harnessInspectionSchema).parse(result),
    };
  }

  function commandError(method: HarnessMethod, { cause: error }: HarnessOperationError) {
    if (error instanceof CommandFailure) return new HarnessCommandError("harness-error");
    if (error instanceof AgentNotHomedHere)
      return new HarnessCommandError("agent-not-home", error.message);
    if (error instanceof WorkspaceRejected)
      return new HarnessCommandError("invalid-workspace", error.message);
    if (
      method === "synchronize" &&
      error instanceof HarnessWorkerError &&
      error.code === "invalid-config"
    )
      return new HarnessCommandError(error.code);
    if (error instanceof HarnessWorkerError && error.code === "harness-busy")
      return new HarnessCommandError(
        "harness-busy",
        "Sessions of this harness are open. Finish or close them, then try again.",
      );
    return unavailable();
  }

  const perform = Effect.fn("Harness.perform")(function* (
    method: HarnessMethod,
    value: IpcValue | undefined,
  ) {
    let session = capture();
    const result = yield* Effect.result(
      Effect.gen(function* () {
        const auth = yield* attempt(() => authority.verify());
        if (!(yield* session.ready)) return yield* Effect.fail(unavailable());
        if (identity && identity !== auth.identity) {
          retireWorker();
          session = capture();
        }
        if (method === "synchronize") return yield* synchronize(auth);
        if (!worker || identity !== auth.identity) yield* synchronize(auth);
        return yield* attempt(() => dispatch(auth, method, value));
      }),
    );
    if (Result.isSuccess(result)) return result.success;
    if (result.failure instanceof HarnessCommandError) return yield* Effect.fail(result.failure);
    const error = result.failure.cause;
    if (
      session.ownsWorker() &&
      (error instanceof HarnessAccessDenied ||
        (error instanceof HarnessWorkerError && error.code === "worker-stopped"))
    )
      retireWorker();
    return yield* Effect.fail(commandError(method, result.failure));
  });

  const scheduledUpdates = Effect.fn("Harness.scheduledUpdates")(
    function* (target: HarnessWorker): Effect.fn.Return<void, HarnessOperationError> {
      // Wait for the current account to be verified before sending catalog data to a worker.
      if (target !== worker || !identity || authority.identity !== identity) return;
      const session = capture();
      // Updates are due daily at most: verify the session only when one is due.
      const catalog = yield* attempt(() => authority.catalog());
      if (!session.active()) return;
      const due = yield* scans.due(target, catalog, session.active);
      if (!session.active() || !due.length) return;
      const auth = yield* attempt(() => authority.verify());
      for (const agent of due) {
        if (!session.active() || identity !== auth.identity || target !== worker) return;
        // perform rechecks identity and home ownership. Busy agents retry on the next tick.
        yield* perform("updateSkillPackages", {
          agentId: agent.id,
          harness: agent.harness,
          scheduled: true,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (error.code !== "harness-busy")
                options.diagnostic?.("harness.maintenance.failed", {
                  operation: "update",
                  code: error.code,
                });
            }),
          ),
        );
      }
    },
    (task, target) =>
      task.pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (target !== worker) return;
            const denied = error.cause instanceof HarnessAccessDenied;
            const failure = Cause.isTimeoutError(error.cause) ? "timeout" : "unavailable";
            options.diagnostic?.("harness.maintenance.failed", {
              operation: "authorization",
              code: denied ? "denied" : failure,
            });
            if (denied) disconnect();
          }),
        ),
      ),
  );

  /** The connected worker for the verified organization, or a command error. */
  const connected = Effect.fn("Harness.connected")(function* (organizationId?: string) {
    const session = capture();
    const verified = yield* Effect.result(attempt(() => authority.verify()));
    if (!(yield* session.ready)) return yield* Effect.fail(unavailable());
    if (Result.isFailure(verified)) {
      if (verified.failure.cause instanceof HarnessAccessDenied) retireWorker();
      return yield* Effect.fail(unavailable());
    }
    if (!worker) return yield* Effect.fail(new HarnessCommandError("not-connected"));
    if (identity !== verified.success.identity) {
      retireWorker();
      return yield* Effect.fail(unavailable());
    }
    if (organizationId !== undefined && !workspaces.configured.has(organizationId))
      return yield* Effect.fail(
        new HarnessCommandError(
          workspaces.errors.get(organizationId) ?? "organization-unavailable",
        ),
      );
    return { worker, session };
  });

  const request = Effect.fn("Harness.request")(function* (
    target: Effect.Success<ReturnType<typeof connected>>,
    run: () => Promise<IpcValue>,
  ) {
    if (!(yield* target.session.ready))
      return yield* Effect.fail(new HarnessCommandError("session-changed"));
    const result = yield* Effect.result(attempt(run));
    if (!(yield* target.session.ready))
      return yield* Effect.fail(new HarnessCommandError("session-changed"));
    if (Result.isSuccess(result)) return result.success;
    const code =
      result.failure.cause instanceof HarnessWorkerError
        ? result.failure.cause.code
        : "harness-error";
    return yield* Effect.fail(new HarnessCommandError(code));
  });

  // Close the scope after the reporting fiber exits so its worker-stopped error survives.
  async function runHost<A>(task: Effect.Effect<A, HarnessCommandError>) {
    const scope = lifetime.resources;
    try {
      return await runScoped(scope, task);
    } catch (error) {
      if (
        scope === lifetime.resources &&
        error instanceof HarnessCommandError &&
        error.code === "worker-stopped"
      )
        retireWorker();
      throw error;
    }
  }

  const closeSessions = Effect.fn("Harness.closeSessions")(function* () {
    if (!worker) return;
    const target = yield* connected();
    const organizations = [...workspaces.configured];
    for (const organizationId of organizations)
      yield* request(target, () => target.worker.request("closeOrganization", organizationId));
  });

  const send = Effect.fn("Harness.send")(function* (
    organizationId: string | undefined,
    run: (target: HarnessWorker) => Promise<IpcValue>,
  ) {
    const target = yield* connected(organizationId);
    return yield* request(target, () => run(target.worker));
  });

  function shareSynchronization(task: ReturnType<typeof perform>) {
    if (syncing) return syncing;
    const clear = Effect.sync(() => {
      if (syncing === shared) syncing = undefined;
    });
    const shared = Effect.runSync(Effect.cached(task.pipe(Effect.ensuring(clear))));
    syncing = shared;
    return shared;
  }

  return {
    disconnect,
    closeSessions: () => runHost(closeSessions()),
    run<M extends HarnessMethod>(method: M, value?: IpcValue): Promise<HarnessResult<M>> {
      const parsed = methodSchema.safeParse(method);
      if (
        !parsed.success ||
        (parsed.data === "synchronize" && value !== undefined) ||
        (parsed.data === "status" && !methods.status.input.safeParse(value).success)
      )
        return Promise.reject(new Error("Invalid harness operation."));
      const session = capture();
      const task = Effect.suspend(() =>
        session.active() ? perform(parsed.data, value) : Effect.fail(unavailable()),
      );
      const independent = [
        "readInstall",
        "readSignIn",
        "sendSignInInput",
        "cancelSignIn",
        "cancelInstall",
      ].includes(parsed.data);
      // Discovery and interactive operations wait for earlier writes without blocking their controls.
      const interactive =
        parsed.data === "listModels" ||
        parsed.data === "readQuota" ||
        signInMethodSchema.safeParse(parsed.data).success ||
        installMethodSchema.safeParse(parsed.data).success;
      let work = serial.withPermit(task);
      if (independent) work = task;
      else if (interactive) work = Effect.andThen(serial.withPermit(Effect.void), task);
      const command = parsed.data === "synchronize" ? shareSynchronization(work) : work;
      // Synchronization can replace its worker. Other commands belong to the submitted worker.
      const workerScope = parsed.data === "synchronize" ? undefined : lifetime.resources;
      // SAFETY: perform() returns the contract's output shape for each method; the bridge parses it again.
      return runScoped(lifetime.commands, command, workerScope) as Promise<HarnessResult<M>>;
    },
    async execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>> {
      let parsed: HarnessCommand;
      try {
        parsed = commandSchema.parse(command);
        if (parsed.type === "turn") toolBindingSchema.parse(parsed.context);
      } catch {
        throw new HarnessCommandError("invalid-command");
      }
      const result = await runHost(
        send(parsed.organizationId, (target) => target.request("execute", parsed)),
      );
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
      await runHost(send(undefined, (target) => target.request("closeOrganization", id)));
    },
    async resetMcpConnection(input: {
      organizationId: string;
      connectionId: string;
      agentId?: string;
    }): Promise<void> {
      if (!worker || !workspaces.configured.has(input.organizationId)) return;
      await runHost(
        send(input.organizationId, (target) => target.request("resetMcpConnection", input)),
      );
    },
    refreshAuthority() {
      authority.invalidate();
    },
  };
}
