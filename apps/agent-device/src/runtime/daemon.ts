import { desktopOrigin } from "@substrate/contracts/desktop/links";
import { deviceApiVersion, type DeviceDescriptor } from "@substrate/contracts/device-api";
import { harnessKinds } from "@substrate/contracts/harness-runtime";
import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { createDiagnosticLog } from "../app/diagnostic-log.ts";
import { DeviceError, StorageError } from "../errors.ts";
import { createHarnessController } from "../harness/controller/harness-controller.ts";
import { oauthChallenges } from "../mcp/challenges.ts";
import { createMcpConnectionService } from "../mcp/connection-service.ts";
import { DeviceAuthority } from "../platform/authority.ts";
import { createPlatformClient, platformOrigin } from "../platform/client.ts";
import { deviceRealtime } from "../platform/realtime.ts";
import { createDeviceApi } from "../server/api.ts";
import { createDeviceEvents } from "../server/events.ts";
import { createDeviceHandlers } from "../server/handlers.ts";
import { createClientSessions } from "../server/sessions.ts";
import { atomicWrite } from "../storage/files.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { materializeMigrations } from "../storage/migrations.ts";
import { persistentReplayStore } from "../storage/replay.ts";
import { accountKey, loadIdentity, readPairing, savePairing } from "../storage/state.ts";
import { outboundTunnel } from "../tunnel/outbound.ts";
import { openFileVault } from "../vault/cipher.ts";
import { createHarnessProcess } from "../worker/harness-process.ts";
import { childProcesses } from "../worker/transport.ts";
import { compiledExecutable } from "./executable.ts";
import { startAutonomousHost, type AutonomousHost } from "./host.ts";
import { createUsagePriceCache } from "./usage/price-cache.ts";
import { Effect, Layer, Schedule } from "effect";
import { timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export interface ServeOptions {
  host: string;
  port: number;
  dataDir: string;
  apiUrl?: string;
  localBootstrapFile?: string;
  capturePreview?: PreviewCapture;
  usagePrices?: Pick<ReturnType<typeof createUsagePriceCache>, "read">;
  tunnel?: false | typeof outboundTunnel;
}
const io = <A>(task: () => Promise<A>) =>
  Effect.tryPromise({ try: task, catch: (cause) => new StorageError({ cause }) });

export const serveDevice = Effect.fn("device.serve")(function* (options: ServeOptions) {
  if (!["127.0.0.1", "localhost", "::1"].includes(options.host) && options.localBootstrapFile)
    return yield* new DeviceError({
      code: "BOOTSTRAP_REQUIRES_LOOPBACK",
      message: "Local bootstrap requires loopback binding.",
    });
  yield* acquireDataLock(options.dataDir);
  const cipher = yield* io(() => openFileVault(options.dataDir));
  const identity = yield* io(() => loadIdentity(options.dataDir, cipher));
  const initial = yield* io(() => readPairing(options.dataDir, cipher));
  if (options.apiUrl && platformOrigin(options.apiUrl) !== initial.platformOrigin)
    return yield* new DeviceError({
      code: "PLATFORM_MISMATCH",
      message: "Pair this directory with the selected platform before serving.",
    });
  const events = yield* Effect.acquireRelease(Effect.sync(createDeviceEvents), (events) =>
    Effect.sync(() => events.close()),
  );
  const client = createPlatformClient({
    state: initial,
    save: (state) => savePairing(options.dataDir, cipher, state),
    onFenced: () => {
      sessions.revokeAll();
      shutdown.abort();
    },
  });
  // Rotation can finish a durable credential write; drain it before releasing the directory lock.
  yield* Effect.addFinalizer(() => Effect.promise(() => client.close()));
  const authority = new DeviceAuthority(client);
  const shutdown = new AbortController();
  const bootstrapToken = options.localBootstrapFile
    ? (yield* io(() => readFile(options.localBootstrapFile!, "utf8"))).trim()
    : undefined;
  if (bootstrapToken && bootstrapToken.length < 32)
    return yield* new DeviceError({
      code: "INVALID_BOOTSTRAP",
      message: "Bootstrap token is too short.",
    });
  const replay = persistentReplayStore(options.dataDir);
  const sessions = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createClientSessions({
        state: client.state,
        active: client.active,
        consume: (jti, expiresAt) => replay.consume(jti, expiresAt),
        bootstrapToken,
      }),
    ),
    (sessions) => Effect.sync(sessions.revokeAll),
  );
  const accountsDirectory = join(options.dataDir, "accounts");
  const nativePreview = options.capturePreview;
  let previewEnabled = !!nativePreview;
  const capturePreview: PreviewCapture | undefined =
    nativePreview &&
    (async (input) => {
      if (!previewEnabled) throw new Error("Native preview capture unavailable.");
      return nativePreview(input);
    });
  const directory = join(accountsDirectory, accountKey(initial.platformOrigin, initial.userId));
  yield* io(() => mkdir(directory, { recursive: true, mode: 0o700 }));
  const migrationsDirectory = yield* io(() => materializeMigrations(options.dataDir));
  const usagePrices =
    options.usagePrices ?? createUsagePriceCache({ directory: join(options.dataDir, "cache") });
  let host: AutonomousHost;
  const connections = new Map<string, ReturnType<typeof createMcpConnectionService>>();
  const challenges = yield* Effect.acquireRelease(
    Effect.sync(() =>
      oauthChallenges({
        platformOrigin: initial.platformOrigin,
        deviceId: initial.credentials.deviceId,
        userId: initial.userId,
      }),
    ),
    (challenges) => Effect.promise(() => challenges.close()),
  );
  const harness = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createHarnessController({
        diagnostic: createDiagnosticLog(join(options.dataDir, "harness-controller.log")),
        installationId: identity.installationId,
        backend: initial.platformOrigin,
        accountsDirectory,
        fetchAPI: client.fetchAPI,
        authority,
        capturePreview,
        mcpServers: { forAgent: (org, agent) => host.store.mcpConnections.forAgent(org, agent) },
        workspaces: {
          get: (org, agent) => host.store.workspaces.get(org, agent),
          set: async (org, agent, path) => {
            await host.store.workspaces.set(org, agent, path, Date.now());
            host.runtimeFor(org).agentsChanged();
          },
        },
        pickWorkspace: async () => null,
        localToolHandler: (request) =>
          host.runtimeFor(request.organizationId).handleLocalTool(request),
        onResult: (request, result, decided) =>
          host.runtimeFor(request.organizationId).observeToolCall(request, result, decided),
        approval: {
          status: (org, id) => host.server.requestStatus(org, id),
          waiting: (request, id) =>
            host.runtimeFor(request.organizationId).awaitApproval(request, id),
          nextChange: (organizationId, milliseconds) =>
            host.nextChange(organizationId, milliseconds),
        },
        onAuthChange: ({ organizationId, harness }) =>
          events.publish({
            version: 1,
            id: crypto.randomUUID(),
            organizationId,
            type: "harness",
            harness,
          }),
        onStatusChange: ({ organizationId, harness }) =>
          events.publish({
            version: 1,
            id: crypto.randomUUID(),
            organizationId,
            type: "harness",
            harness,
          }),
        onSkillsChange: ({ organizationId, agentId }) =>
          events.publish({
            version: 1,
            id: crypto.randomUUID(),
            organizationId,
            type: "skills",
            agentId,
          }),
        createWorker: (account, proxy, tools, auth, status, gateway) =>
          createHarnessProcess(
            childProcesses,
            compiledExecutable
              ? process.execPath
              : fileURLToPath(new URL("../worker/harness-worker.ts", import.meta.url)),
            account,
            (event) => host.onHarnessEvent(event),
            proxy,
            tools,
            { gateway },
            (request) => {
              authority.requireOrganization(request.organizationId);
              return mcp(request.organizationId).credentials(request);
            },
            auth,
            status,
          ),
      }),
    ),
    (harness) => Effect.sync(() => harness.disconnect()),
  );
  const mcp = (organizationId: string) => {
    authority.requireOrganization(organizationId);
    let service = connections.get(organizationId);
    if (!service) {
      service = createMcpConnectionService({
        organization: async () => ({
          organizationId,
          catalog: () => authority.catalogFor(organizationId),
        }),
        store: async () => host.store.mcpConnections,
        cipher,
        openBrowser: (url) => challenges.openBrowser(organizationId, url),
        onChange: async (scope) => {
          await harness.resetMcpConnection(scope);
          events.publish({ version: 1, id: crypto.randomUUID(), organizationId, type: "mcp" });
        },
      });
      connections.set(organizationId, service);
    }
    return service;
  };
  host = yield* startAutonomousHost({
    authority,
    installationId: identity.installationId,
    path: join(directory, "agent-work.sqlite"),
    migrationsDirectory,
    device: { name: hostname(), platform: process.platform },
    harness: {
      synchronize: () => harness.run("synchronize").then(() => {}),
      execute: (command) => harness.execute(command),
      closeOrganization: (organizationId) => harness.closeOrganization(organizationId),
    },
    notify: (organizationId, change) =>
      events.publish({
        version: 1,
        id: crypto.randomUUID(),
        organizationId,
        type: "agent-work",
        agentId: change.userAgentId,
        turnId: change.turnId,
      }),
  });
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      await Promise.all([...connections.values()].map((service) => service.reset()));
    }),
  );
  host.startRetention();
  yield* io(host.start);
  yield* deviceRealtime(client, host.receive).pipe(Effect.forkScoped);
  // Avoid invalidating the bearer while the first host requests are in flight.
  const remaining = Date.parse(client.state().credentials.accessExpiresAt) - Date.now();
  yield* client.refresh.pipe(
    Effect.catch((error) => Effect.logWarning(error.code)),
    Effect.repeat(Schedule.spaced("10 minutes")),
    Effect.delay(Math.max(0, Math.min(remaining - 60_000, 600_000))),
    Effect.forkScoped,
  );
  let ready = true;
  const descriptor = (): DeviceDescriptor => ({
    deviceId: client.state().credentials.deviceId,
    protocolVersion: deviceApiVersion,
    runtimeVersion: "0.1.0",
    name: hostname(),
    platform: process.platform,
    deviceKind: bootstrapToken ? "desktop_bundled" : "standalone_daemon",
    capabilities: {
      harnesses: [...harnessKinds],
      interfacePreview: previewEnabled,
      filesystemBrowse: true,
    },
    ready: ready && client.active(),
  });
  const manifest = join(options.dataDir, "runtime.json");
  let manifestWrites = Promise.resolve();
  const writeManifest = (origin: string) => {
    const result = manifestWrites.then(() =>
      atomicWrite(
        manifest,
        JSON.stringify({
          url: origin,
          pid: process.pid,
          installationId: identity.installationId,
          platformOrigin: initial.platformOrigin,
          userId: initial.userId,
          bootstrapToken: bootstrapToken ?? null,
          ...descriptor(),
        }),
      ),
    );
    manifestWrites = result.catch(() => {});
    return result;
  };
  let localOrigin: string | undefined;
  const report = io(() =>
    client.call("/devices/me/capabilities", z.object({}), {
      protocolVersion: deviceApiVersion,
      runtimeVersion: "0.1.0",
      capabilities: descriptor().capabilities,
      directEndpoints: [
        {
          url: localOrigin!,
          kind: ["127.0.0.1", "localhost", "::1"].includes(options.host) ? "loopback" : "lan",
        },
      ],
    }),
  ).pipe(Effect.catch(() => Effect.logWarning("Could not report device capabilities.")));
  const runPromise = Effect.runPromiseWith(yield* Effect.context());
  const authenticateLocal = (token: string) =>
    !!bootstrapToken &&
    Buffer.byteLength(token) === Buffer.byteLength(bootstrapToken) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(bootstrapToken));
  const hosts: string[] = [];
  const app = createDeviceApi({
    descriptor,
    sessions,
    events,
    hosts,
    origins: [initial.platformOrigin, desktopOrigin, ...(initial.clientOrigins ?? [])],
    handlers: createDeviceHandlers({
      host,
      authority,
      harness,
      mcp,
      challenges,
      usagePrices,
      dataDirectory: options.dataDir,
    }),
    detachLocal: async (token) => {
      const active = ready && !shutdown.signal.aborted;
      if (!authenticateLocal(token) || !localOrigin || !active) return false;
      previewEnabled = false;
      await writeManifest(localOrigin);
      await runPromise(report.pipe(Effect.timeoutOption("1 second")));
      return true;
    },
    stopLocal: (token) => {
      if (!authenticateLocal(token)) return false;
      // Let the acknowledgement leave the socket before closing API, host leases and storage.
      setTimeout(() => shutdown.abort(), 0);
      return true;
    },
  });
  const server = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        Bun.serve({
          hostname: options.host,
          port: options.port,
          fetch: app.fetch,
          idleTimeout: 0,
          maxRequestBodySize: 1024 * 1024,
        }),
      catch: () =>
        new DeviceError({ code: "LISTEN_FAILED", message: "Could not bind Device API." }),
    }),
    (server) =>
      Effect.promise(async () => {
        ready = false;
        sessions.revokeAll();
        await server.stop(true);
      }),
  );
  const url = new URL(server.url);
  localOrigin = url.origin;
  hosts.push(url.host);
  if (options.host === "127.0.0.1") hosts.push(`localhost:${server.port}`);
  if (options.tunnel !== false)
    yield* (options.tunnel ?? outboundTunnel)(client, {
      fetch: app.fetch,
      origin: url.origin,
    }).pipe(Effect.forkScoped);
  yield* Effect.acquireRelease(
    io(() => writeManifest(url.origin)),
    () =>
      Effect.promise(async () => {
        ready = false;
        await manifestWrites;
        await rm(manifest, { force: true });
      }),
  );
  yield* report.pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.forkScoped);
  yield* Effect.logInfo(`Substrate device listening at ${url.origin}`);
  yield* Effect.callback<void>((resume) => {
    const stop = () => resume(Effect.void);
    if (shutdown.signal.aborted) stop();
    else shutdown.signal.addEventListener("abort", stop, { once: true });
    return Effect.sync(() => shutdown.signal.removeEventListener("abort", stop));
  });
  return yield* new DeviceError({
    code: "DEVICE_REVOKED",
    message: "Device runtime revoked or fenced.",
  });
});

export const daemonLayer = (options: ServeOptions) => Layer.effectDiscard(serveDevice(options));
