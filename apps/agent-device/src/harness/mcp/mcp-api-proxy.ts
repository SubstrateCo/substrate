import {
  workspaceApiResult,
  type WorkspaceApiProxy,
  type WorkspaceApiRequest,
  type WorkspaceApiResult,
} from "@substrate/contracts/agent-tools/mcp";
import { mcpCall, mcpTools } from "@substrate/contracts/agent-tools/tools";
import {
  approvalPendingCode,
  type AgentRequestStatus,
  type ProposalOutcome,
} from "@substrate/contracts/agent-work";
import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import type { PreviewCapture } from "@substrate/contracts/interfaces";
import { previewTransport } from "@substrate/contracts/interfaces";

import { approvalBackstopMs, approvalPollMs, approvalWaitMs } from "./request-limits.ts";

export interface DecidedInTurn {
  requestId: string;
}

export interface ApprovalWaiter {
  status(
    organizationId: string,
    requestId: string,
  ): Promise<{ status: AgentRequestStatus; outcome: ProposalOutcome | null }>;
  waiting(request: WorkspaceApiRequest, requestId: string): (() => void) | null;
  /**
   * While realtime hints reach this desktop: resolves at the organization's next agent-work change,
   * which the owner's decision sends, or after milliseconds. Null when hints may not arrive.
   */
  nextChange?: (organizationId: string, milliseconds: number) => Promise<void> | null;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}

const declined: WorkspaceApiResult = {
  success: false,
  error: { code: "DECLINED", message: "Your owner declined this call. Do not retry it." },
};
const unreadable: WorkspaceApiResult = {
  success: false,
  error: {
    code: "RESULT_UNAVAILABLE",
    message:
      "Your owner approved this call and it ran, but its result could not be read. Do not retry it.",
  },
};

function decidedResult(
  request: WorkspaceApiRequest,
  state: { status: AgentRequestStatus; outcome: ProposalOutcome | null },
): WorkspaceApiResult | null {
  const { outcome } = state;
  if (!outcome) return null;
  if (outcome.status === "declined") return declined;
  if (outcome.status === "failed")
    return { success: false, error: { code: "FAILED", message: outcome.error } };
  const data = mcpTools[request.tool].output.safeParse(outcome.result);
  if (outcome.result === undefined || !data.success) return unreadable;
  return { success: true, data: outcome.result };
}

const closedStatuses = new Set(["cancelled", "expired"]);

async function readDecision(
  approval: ApprovalWaiter,
  request: WorkspaceApiRequest,
  requestId: string,
): Promise<WorkspaceApiResult | "closed" | null> {
  const state = await approval.status(request.organizationId, requestId).catch(() => null);
  if (!state) return null;
  if (closedStatuses.has(state.status)) return "closed";
  return decidedResult(request, state);
}

async function awaitDecision(
  approval: ApprovalWaiter,
  request: WorkspaceApiRequest,
  requestId: string,
  isActive: () => boolean,
  wait: boolean,
  startedAt: number,
): Promise<WorkspaceApiResult | null> {
  const now = approval.now ?? Date.now;
  const sleep =
    approval.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const deadline = startedAt + approvalWaitMs;
  for (;;) {
    const decision = await readDecision(approval, request, requestId);
    if (decision === "closed") return null;
    if (decision) return decision;
    if (!wait || !isActive() || now() + approvalPollMs > deadline) return null;
    const hinted = approval.nextChange?.(
      request.organizationId,
      Math.min(approvalBackstopMs, deadline - now()),
    );
    await (hinted ?? sleep(approvalPollMs));
    if (!isActive()) return null;
  }
}

export function createMcpApiProxy(options: {
  backend: string;
  capturePreview?: PreviewCapture;
  isActive: () => boolean;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
  approval?: ApprovalWaiter;
  onResult: (
    request: Parameters<WorkspaceApiProxy>[0],
    result: Awaited<ReturnType<WorkspaceApiProxy>>,
    decided?: DecidedInTurn,
  ) => void | Promise<void>;
}): WorkspaceApiProxy {
  async function recorded(
    request: WorkspaceApiRequest,
    result: WorkspaceApiResult,
    decided?: DecidedInTurn,
  ): Promise<WorkspaceApiResult> {
    try {
      await options.onResult(request, result, decided);
      return result;
    } catch {
      return {
        success: false,
        error: {
          code: "RESULT_UNAVAILABLE",
          message:
            "The server answered, but its result could not be recorded. Do not retry this call.",
        },
      };
    }
  }
  return async (raw) => {
    const request = mcpCall.parse(raw);
    mcpTools[request.tool].input.parse(request.input);
    if (!options.isActive()) throw new Error("MCP connection closed.");
    const startedAt = (options.approval?.now ?? Date.now)();
    const url = new URL("/api/v1/mcp/call", options.backend);
    const init: RequestInit = {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", [apiProtocolHeader]: String(apiProtocol) },
      body: JSON.stringify(request),
    };
    const response = await options.fetchAPI(url.href, init);
    const parsed = workspaceApiResult.safeParse(await response.json().catch(() => undefined));
    // A gateway or proxy answered in place of the server: name the status for the diagnostic log.
    if (!parsed.success)
      throw new Error(`Workspace API answered HTTP ${response.status} without a result.`);
    const result = parsed.data;
    if (request.tool === "preview_interface" && result.success) {
      const { root, ...report } = previewTransport.parse(result.data);
      const { viewport, theme } = mcpTools.preview_interface.input.parse(request.input);
      if (viewport === "check") return recorded(request, { success: true, data: report });
      if (!options.isActive()) throw new Error("MCP connection closed.");
      let jpeg: string | undefined;
      let data: typeof report = report;
      try {
        if (!root || !options.capturePreview) throw new Error("Preview unavailable");
        const frame = await options.capturePreview({ root, viewport, theme });
        jpeg = frame.jpeg;
        data = {
          ...report,
          width: frame.width,
          height: frame.height,
          contentHeight: frame.contentHeight,
          issues: [...report.issues, ...frame.issues].slice(0, 8),
        };
      } catch {
        data = {
          ...report,
          issues: ["Screenshot unavailable. Only structural checks ran.", ...report.issues].slice(
            0,
            8,
          ),
        };
      }
      if (!options.isActive()) throw new Error("MCP connection closed.");
      const receipt = await recorded(request, { success: true, data });
      return receipt.success && jpeg ? { success: true, data: { ...data, jpeg } } : receipt;
    }
    if (!result.success && result.error.code === "WORKSPACE_CHANGED")
      return {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Workspace changed. Start a new agent run in this workspace.",
        },
      };
    const requestId =
      !result.success && result.error.code === approvalPendingCode ? result.error.requestId : null;
    if (!requestId || !options.approval) {
      return recorded(request, result);
    }
    const release = options.approval.waiting(request, requestId);
    const wait = release !== null;
    try {
      const decided = await awaitDecision(
        options.approval,
        request,
        requestId,
        options.isActive,
        wait,
        startedAt,
      );
      if (decided) return await recorded(request, decided, { requestId });
      return await recorded(request, result);
    } finally {
      release?.();
    }
  };
}
