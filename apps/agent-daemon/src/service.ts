import { createDiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import type { rpc } from "@substrate/agent-daemon-client/rpc";
import {
  apiResponse,
  bridgeCall,
  capturedPreview,
  daemonMethod,
  update,
  type DaemonConfig,
  type DaemonEvent,
} from "@substrate/contracts/agent-daemon";
import { agentWorkChangeChannel } from "@substrate/contracts/agent-work/desktop";
import { handleBridge } from "@substrate/contracts/desktop/ipc";
import * as ipc from "@substrate/contracts/harness/ipc";

import { createAgentWorkService } from "./agents/service.ts";
import { createUsagePriceCache } from "./agents/usage/price-cache.ts";
import { createHarnessController } from "./harness/controller/harness-controller.ts";
import { createHarnessProcess, type WorkerRetention } from "./harness/worker/harness-process.ts";
import { nodeProcess } from "./harness/worker/node-process.ts";
import { createMcpConnectionService } from "./mcp/connection-service.ts";
import { readProcessUsage } from "./process-usage.ts";
import { DesktopSessionAuthority } from "./session/desktop-session-authority.ts";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export function createDaemon(config: DaemonConfig, peer: ReturnType<typeof rpc>) {
  let stopping = false;
  const fetchAPI = async (url: string, init: RequestInit) => {
    const result = apiResponse.parse(
      await peer.call(
        "api",
        {
          url,
          method: init.method ?? "GET",
          body: init.body,
        },
        init.signal ?? undefined,
      ),
    );
    return new Response(result.body || null, { status: result.status, headers: result.headers });
  };
  const options = { ...config, fetchAPI };
  const authority = new DesktopSessionAuthority(options);
  authority.onChange(() => peer.notify("sessionChanged"));
  const prices = createUsagePriceCache({ directory: config.cacheDirectory });
  const notify = (channel: string, value: DaemonEvent) => peer.notify("event", { channel, value });
  const agentWork = createAgentWorkService({
    ...options,
    migrationsDirectory: fileURLToPath(new URL("./client-storage-migrations/", import.meta.url)),
    resetConnections: (): Promise<void> => mcp.reset(),
    authority,
    usagePrices: (ids) => prices.read(ids),
    harness: {
      synchronize: () => harness.run("synchronize").then(() => {}),
      execute: (command) => harness.execute(command),
      closeOrganization: (organizationId) => harness.closeOrganization(organizationId),
    },
    notify: (change) => notify(agentWorkChangeChannel, change),
    blocked: () => stopping,
    log: (message) => console.warn(message),
  });
  const mcp = createMcpConnectionService({
    organization: async () => {
      const { organizationId } = await authority.verify();
      return { organizationId, catalog: () => authority.catalogFor(organizationId) };
    },
    store: (organizationId) => agentWork.mcpConnections(organizationId),
    cipher: {
      encrypt: async (value) => z.string().parse(await peer.call("encrypt", value)),
      decrypt: async (value) => z.string().parse(await peer.call("decrypt", value)),
    },
    openBrowser: (url) => peer.notify("openBrowser", url),
    onChange: (scope) => harness.resetMcpConnection(scope),
  });
  const retention = new Set<() => WorkerRetention>();
  const harness = createHarnessController({
    ...options,
    authority,
    diagnostic: createDiagnosticLog(join(config.cacheDirectory, "harness-controller.log")),
    onAuthChange: (change) => notify(ipc.authChangeChannel, change),
    onStatusChange: (change) => notify(ipc.statusChangeChannel, change),
    onSkillsChange: (change) => notify(ipc.skillsChangeChannel, change),
    localToolHandler: (request) => agentWork.handleLocalTool(request),
    mcpServers: agentWork.mcpServers,
    workspaces: agentWork.workspaces,
    pickWorkspace: async () =>
      z
        .string()
        .nullable()
        .parse(await peer.call("pickWorkspace")),
    capturePreview: async (input) =>
      capturedPreview.parse(await peer.call("capturePreview", input)),
    onResult: (request, result, decided) => agentWork.observeToolCall(request, result, decided),
    approval: {
      status: (organizationId, requestId) => agentWork.requestStatus(organizationId, requestId),
      waiting: (request, requestId) => agentWork.awaitApproval(request, requestId),
      nextChange: (organizationId, milliseconds) =>
        agentWork.nextChange(organizationId, milliseconds),
    },
    createWorker: (directory, proxy, localTools, onAuthChange, onStatusChange, gateway) =>
      createHarnessProcess(
        nodeProcess,
        fileURLToPath(new URL("./harness-worker-entry.mjs", import.meta.url)),
        directory,
        (event) => agentWork.onHarnessEvent(event),
        proxy,
        localTools,
        {
          log: createDiagnosticLog(join(directory, "logs", "harness-worker.log")),
          gateway,
          retention,
        },
        (request) => mcp.credentials(request),
        onAuthChange,
        onStatusChange,
      ),
  });
  const dispatch = handleBridge(ipc.channel, ipc.methods, {
    status: (input) => harness.run("status", input),
    synchronize: () => harness.run("synchronize"),
    disconnect: () => {
      throw new Error("Disconnect the client session.");
    },
    listModels: (input) => harness.run("listModels", input),
    readQuota: (input) => harness.run("readQuota", input),
    scanConfiguration: (input) => harness.run("scanConfiguration", input),
    scanSkillPackages: (input) => harness.run("scanSkillPackages", input),
    previewSkillSource: (input) => harness.run("previewSkillSource", input),
    installSkillPackage: (input) => harness.run("installSkillPackage", input),
    removeSkillPackage: (input) => harness.run("removeSkillPackage", input),
    updateSkillPackages: (input) => harness.run("updateSkillPackages", input),
    setSkillUpdateFrequency: (input) => harness.run("setSkillUpdateFrequency", input),
    saveSkill: (input) => harness.run("saveSkill", input),
    deleteSkill: (input) => harness.run("deleteSkill", input),
    resetDefaults: (input) => harness.run("resetDefaults", input),
    "mcp.list": () => mcp.list(),
    "mcp.save": (input) => mcp.save(input),
    "mcp.delete": (input) => mcp.delete(input),
    "mcp.setAgent": (input) => mcp.setAgent(input),
    "mcp.test": (input) => mcp.test(input),
    "mcp.signIn": (input) => mcp.signIn(input),
    "mcp.cancelSignIn": (input) => mcp.cancelSignIn(input),
    "mcp.signOut": (input) => mcp.signOut(input),
    "mcp.catalogLogos": () => mcp.catalogLogos(),
    "mcp.favicon": (input) => mcp.favicon(input),
    chooseWorkspace: (input) => harness.run("chooseWorkspace", input),
    clearWorkspace: (input) => harness.run("clearWorkspace", input),
    signIn: (input) => harness.run("signIn", input),
    readSignIn: (input) => harness.run("readSignIn", input),
    sendSignInInput: (input) => harness.run("sendSignInInput", input),
    cancelSignIn: (input) => harness.run("cancelSignIn", input),
    signOut: (input) => harness.run("signOut", input),
    installHarness: (input) => harness.run("installHarness", input),
    readInstall: (input) => harness.run("readInstall", input),
    cancelInstall: (input) => harness.run("cancelInstall", input),
  });
  return {
    async handle(method: z.output<typeof daemonMethod>, params: z.core.util.JSONType | undefined) {
      if (stopping) throw new Error("Daemon shutting down.");
      switch (method) {
        case "start":
          return agentWork.start();
        case "realtime":
          return agentWork.onRealtime(update.parse(params));
        case "organization":
          return (await authority.verify()).organizationId;
        case "diagnostics":
          return {
            daemon: readProcessUsage(),
            workers: await Promise.all(
              Array.from(retention, async (read) => {
                const { sample, ...state } = read();
                return { ...state, metrics: await sample?.() };
              }),
            ),
          };
        case "agentWork":
        case "harness": {
          const input = bridgeCall.parse(params);
          return method === "agentWork"
            ? agentWork.call(input.method, input.value)
            : dispatch(input.method, input.value);
        }
        default:
          throw new Error("Unknown daemon operation.");
      }
    },
    async shutdown() {
      stopping = true;
      try {
        await agentWork.stop();
      } finally {
        try {
          await harness.closeSessions();
        } finally {
          harness.disconnect();
          authority.invalidate();
        }
      }
    },
  };
}
