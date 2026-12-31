import { createDiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import { agentToolProvider } from "@substrate/contracts/agent-tools";
import { isHarnessErrorCode } from "@substrate/contracts/harness-runtime";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";
import {
  createHarnessHost,
  diagnosticError,
  type RuntimeHarnessHost,
} from "@substrate/harness-runtime";

import { readProcessUsage } from "../../process-usage.ts";
import {
  HarnessWorkerError,
  type HarnessWorkerRequest,
  type HarnessWorkerResult,
} from "./protocol.ts";
import { createToolOutcomeDiagnostics } from "./tool-outcome-diagnostics.ts";
import {
  createCredentialProxy,
  createGatewayProxy,
  createLocalToolProxy,
  createWorkspaceProxy,
  type CredentialResponse,
  type GatewayResponse,
  type LocalToolResponse,
  type WorkspaceApiResponse,
} from "./workspace-proxy.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Serializable } from "node:child_process";
import { join } from "node:path";

function errorCode(cause: unknown) {
  const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
  return isHarnessErrorCode(code) ? code : "harness-error";
}

const immediateMethods = [
  "inspect",
  "execute",
  "listModels",
  "readQuota",
  "signIn",
  "readSignIn",
  "sendSignInInput",
  "cancelSignIn",
  "signOut",
  "installHarness",
  "readInstall",
  "cancelInstall",
] as const;

function isImmediate(
  request: HarnessWorkerRequest,
): request is Extract<HarnessWorkerRequest, { method: (typeof immediateMethods)[number] }> {
  return immediateMethods.some((method) => method === request.method);
}

const port = {
  postMessage(message: Serializable) {
    if (process.connected) process.send?.(message);
  },
};
process.once("disconnect", () => {
  setTimeout(() => process.exit(1), 2_000).unref();
  void Promise.resolve(host?.dispose()).finally(() => process.exit(0));
});
let host: RuntimeHarnessHost | undefined;
const warmed = new Set<HarnessKind>();
let queue = Promise.resolve();
const diagnosticContext = new AsyncLocalStorage<{ workerRequestId: number; workerId: string }>();
let log: ReturnType<typeof createDiagnosticLog> = () => {};
const workspaceProxy = createWorkspaceProxy((message) => port.postMessage(message));
const localToolProxy = createLocalToolProxy((message) => port.postMessage(message));
const credentialProxy = createCredentialProxy((message) => port.postMessage(message));
const gatewayProxy = createGatewayProxy((message) => port.postMessage(message));

function reply(request: HarnessWorkerRequest, task: () => Promise<HarnessWorkerResult>) {
  return diagnosticContext.run(
    { workerRequestId: request.id, workerId: request.workerId },
    async () => {
      const started = Date.now();
      try {
        const result = await task();
        log("harness.worker.request-completed", {
          level: "info",
          method: request.method,
          ms: Date.now() - started,
        });
        port.postMessage({ id: request.id, result });
      } catch (cause) {
        const fields = {
          level: "error",
          method: request.method,
          ms: Date.now() - started,
          ...diagnosticError(cause),
        };
        if (request.method === "execute")
          log("harness.worker.request-failed", {
            ...fields,
            command: request.value.type,
            sessionId: request.value.sessionId,
          });
        else log("harness.worker.request-failed", fields);
        port.postMessage({
          id: request.id,
          error: "Harness operation failed.",
          code: errorCode(cause),
        });
      }
    },
  );
}

process.on(
  "message",
  (
    data:
      | { sampleId: number }
      | HarnessWorkerRequest
      | WorkspaceApiResponse
      | LocalToolResponse
      | CredentialResponse
      | GatewayResponse,
  ) => {
    if ("sampleId" in data) {
      port.postMessage({ sampleId: data.sampleId, metrics: readProcessUsage() });
      return;
    }
    if ("gatewayResponse" in data) {
      gatewayProxy.receive(data);
      return;
    }
    if ("apiResponse" in data) {
      workspaceProxy.receive(data);
      return;
    }
    if ("localResponse" in data) {
      localToolProxy.receive(data);
      return;
    }
    if ("credentialResponse" in data) {
      credentialProxy.receive(data);
      return;
    }
    if (data.method === "dispose") {
      workspaceProxy.dispose();
      localToolProxy.dispose();
      credentialProxy.dispose();
      gatewayProxy.dispose();
      void reply(data, async () => host?.dispose());
      return;
    }
    if (data.method === "closeOrganization") {
      const current = host;
      void reply(data, async () => current?.closeOrganization(data.value));
      return;
    }
    if (data.method === "resetMcpConnection") {
      const current = host;
      void reply(data, async () => current?.resetMcpConnection(data.value));
      return;
    }
    if (isImmediate(data)) {
      const current = host;
      if (!current) {
        void reply(data, async () => {
          throw new HarnessWorkerError("not-initialized");
        });
        return;
      }
      void reply(data, () => {
        switch (data.method) {
          case "inspect":
            return current.inspect(data.value);
          case "execute":
            return current.execute(data.value);
          case "listModels":
            return current.listModels(data.value);
          case "readQuota":
            return current.readQuota(data.value);
          case "signIn":
            return current.signIn(data.value);
          case "readSignIn":
            return current.readSignIn(data.value);
          case "sendSignInInput":
            return current.sendSignInInput(data.value);
          case "cancelSignIn":
            return current.cancelSignIn(data.value);
          case "signOut":
            return current.signOut(data.value);
          case "installHarness":
            return current.installHarness(data.value);
          case "readInstall":
            return current.readInstall(data.value);
          case "cancelInstall":
            return current.cancelInstall(data.value);
        }
      });
      return;
    }
    queue = queue.then(() =>
      reply(data, async () => {
        if (data.method === "initialize") {
          const write = createDiagnosticLog(join(data.value, "logs", "acp.log"));
          const outcomes = createToolOutcomeDiagnostics(write);
          log = (event, fields) =>
            outcomes.record(event, { ...diagnosticContext.getStore(), ...fields });
          const initialized = await createHarnessHost({
            accountDirectory: data.value,
            resumeConfigurations: data.resume,
            log,
            onAuthChange: (harness) => port.postMessage({ authChanged: harness }),
            onStatusChange: (harness) => port.postMessage({ statusChanged: harness }),
            signIn: { onJobChange: (job) => port.postMessage({ job }) },
            install: { onJobChange: (job) => port.postMessage({ job }) },
            tools: agentToolProvider({
              workspace: workspaceProxy.request,
              local: localToolProxy.request,
              managed: gatewayProxy.request,
            }),
            credentials: credentialProxy.request,
          });
          host = initialized;
          initialized.subscribe((event) => {
            outcomes.observe(event);
            port.postMessage({ event });
          });
          // Populate CLI snapshots before a renderer opens agent creation. No ACP peers yet.
          if (!data.resume) void initialized.inspect();
          return undefined;
        }
        if (!host) throw new HarnessWorkerError("not-initialized");
        switch (data.method) {
          case "configure": {
            await host.configure(data.value);
            for (const agent of data.value.agents) {
              if (!agent.enabled || warmed.has(agent.harness)) continue;
              warmed.add(agent.harness);
              // Warm only harnesses already used by this account, once per worker lifetime.
              void host
                .listModels({
                  organizationId: data.value.organizationId,
                  harness: agent.harness,
                })
                .catch(() => {});
            }
            return;
          }
          case "scanConfiguration":
            return host.scanConfiguration(data.value);
          case "scanSkillPackages":
            return host.scanSkillPackages(data.value);
          case "previewSkillSource":
            return host.previewSkillSource(data.value);
          case "installSkillPackage":
            return host.installSkillPackage(data.value);
          case "removeSkillPackage":
            return host.removeSkillPackage(data.value);
          case "updateSkillPackages":
            return host.updateSkillPackages(data.value);
          case "setSkillUpdateFrequency":
            return host.setSkillUpdateFrequency(data.value);
          case "saveSkill":
            return host.saveSkill(data.value);
          case "deleteSkill":
            return host.deleteSkill(data.value);
          case "resetDefaults":
            return host.resetDefaults(data.value);
          default:
            throw new Error("Unsupported harness operation.", { cause: data satisfies never });
        }
      }),
    );
  },
);
