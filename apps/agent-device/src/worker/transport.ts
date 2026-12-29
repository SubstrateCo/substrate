import type { ManagedGatewayRequest } from "@substrate/contracts/agent-tools/gateway";
import type {
  WorkspaceApiRequest,
  LocalToolRequest,
  WorkspaceApiResult,
} from "@substrate/contracts/agent-tools/mcp";
import type {
  HarnessEvent,
  HarnessKind,
  HarnessErrorCode,
  McpCredentialRequest,
  McpCredentials,
} from "@substrate/contracts/harness-runtime";
import type { JobSnapshot } from "@substrate/harness-runtime/job-history";

import type { HarnessWorkerRequest, HarnessWorkerResult } from "./protocol.ts";
import { fork } from "node:child_process";
import { EventEmitter } from "node:events";

/** Internal IPC envelopes; method results and events are decoded by the receiving host. */
export type WorkerEnvelope =
  | HarnessWorkerRequest
  | {
      id?: number;
      result?: HarnessWorkerResult | WorkspaceApiResult | McpCredentials;
      error?: string;
      code?: HarnessErrorCode;
      api?: WorkspaceApiRequest;
      local?: LocalToolRequest;
      gateway?: ManagedGatewayRequest;
      credential?: McpCredentialRequest;
      apiResponse?: number;
      localResponse?: number;
      gatewayResponse?: number;
      credentialResponse?: number;
      event?: HarnessEvent;
      authChanged?: HarnessKind;
      statusChanged?: HarnessKind;
      job?: JobSnapshot;
    };

export interface WorkerTransportOptions {
  env: Record<string, string>;
  stdio: "ignore";
  serviceName: string;
}
export interface WorkerTransport extends EventEmitter {
  postMessage(message: WorkerEnvelope): void;
  kill(): void;
}

/** A compiled daemon dispatches its own worker entry using a private command. */
export const childProcesses = {
  fork(entry: string, _args: string[], options: WorkerTransportOptions): WorkerTransport {
    const child = fork(entry, entry === process.execPath ? ["__harness-worker"] : [], {
      execPath: process.execPath,
      env: options.env,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "json",
    });
    // SAFETY: the adapter attaches both required transport methods before returning.
    const transport = new EventEmitter() as WorkerTransport;
    child.on("message", (message) => transport.emit("message", message));
    child.on("exit", (code) => transport.emit("exit", code));
    child.on("error", () => transport.emit("exit", 1));
    transport.postMessage = (message) => {
      if (!child.connected) throw new Error("Worker IPC closed.");
      // SAFETY: this internal channel sends contract objects serialized as JSON.
      child.send(message as Parameters<typeof child.send>[0], (error) => {
        if (error) {
          transport.emit("exit", 1);
          child.kill();
        }
      });
    };
    transport.kill = () => {
      child.kill();
    };
    return transport;
  },
};
