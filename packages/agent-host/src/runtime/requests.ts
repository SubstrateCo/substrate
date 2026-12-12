import type { NewTurnEvent } from "@substrate/client-storage/agent-work";
import type { TurnContext } from "@substrate/contracts/agent-tools";
import {
  blockingRequestTimeoutMs,
  denyResponse,
  type AgentRequestPayload,
  type AgentRequestResponse,
  type TurnProgressState,
} from "@substrate/contracts/agent-work";
import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";
import {
  acpRequestData,
  acpRequestResponse,
  asksForSecret,
  normalizeAcpRequest,
  type AcpRequestData,
} from "@substrate/harness-runtime/requests";

import type { LiveTurn, RuntimeContext } from "./context.ts";
import { runtimeCall } from "./work.ts";
import { Effect, Result } from "effect";

type RequestOpened = Extract<HarnessEventBody, { type: "request.opened" }>;

interface OpenRequest {
  serverId: string | null;
  nativeRequestId: string;
  turnId: string;
  sessionId: string;
  userAgentId: string;
  kind: RequestOpened["kind"];
  data: AcpRequestData;
  payload: AgentRequestPayload;
  live: LiveTurn;
  timer: () => void;
  /** When the request expires into its fallback answer. */
  expiresAt: number;
}

function fallbackResponse(payload: AgentRequestPayload): AgentRequestResponse {
  return denyResponse(payload) ?? { type: "questions", answers: {} };
}

export function createRequestBridge(
  context: RuntimeContext,
  turns: {
    report(live: LiveTurn, state: TurnProgressState): void;
    isLive(live: LiveTurn): boolean;
  },
) {
  const open = new Map<string, OpenRequest>();
  const key = (turnId: string, nativeRequestId: string) => `${turnId}:${nativeRequestId}`;
  const append = (turn: TurnContext, events: NewTurnEvent[]) =>
    runtimeCall(() =>
      context.store.events.append(context.organizationId, turn, events, context.now()),
    );

  const close = (id: string, status: Parameters<typeof context.server.closeRequest>[2]) =>
    runtimeCall(() => context.server.closeRequest(context.organizationId, id, status));
  const closeBestEffort = (id: string, status: Parameters<typeof context.server.closeRequest>[2]) =>
    close(id, status).pipe(
      Effect.catch(() => Effect.sync(() => context.log("Could not close an agent request."))),
    );

  function respond(request: OpenRequest, response: AgentRequestResponse) {
    return runtimeCall(() =>
      context.harness.execute({
        type: "respond",
        organizationId: context.organizationId,
        sessionId: request.sessionId,
        requestId: request.nativeRequestId,
        response: acpRequestResponse(request.kind, request.data, response),
      }),
    );
  }

  function stillWaits(turnId: string) {
    return [...open.values()].some((entry) => entry.turnId === turnId);
  }

  const settle = Effect.fn("agentHost.settleRequest")(function* (
    request: OpenRequest,
    response: AgentRequestResponse,
    status: "delivered" | "expired",
  ) {
    open.delete(key(request.turnId, request.nativeRequestId));
    request.timer();
    const delivered = yield* Effect.isSuccess(respond(request, response));
    if (request.serverId)
      yield* closeBestEffort(
        request.serverId,
        delivered || status === "expired" ? status : "orphaned",
      );
    yield* append(request.live, [
      {
        kind: "request_resolved",
        data: { requestId: request.serverId ?? request.nativeRequestId },
      },
    ]);
    if (!stillWaits(request.turnId)) turns.report(request.live, "running");
    context.progressed({ turnId: request.turnId });
  });

  return {
    opened: Effect.fn("agentHost.openRequest")(function* (
      live: LiveTurn,
      event: Pick<RequestOpened, "requestId" | "kind" | "data">,
    ) {
      const data = acpRequestData.parse(event.data);
      const payload = normalizeAcpRequest(event.kind, data);
      if (!payload) {
        yield* runtimeCall(() =>
          context.harness.execute({
            type: "respond",
            organizationId: context.organizationId,
            sessionId: live.sessionId,
            requestId: event.requestId,
            response: event.kind === "permission" ? null : { action: "decline" },
          }),
        ).pipe(
          Effect.catch(() => Effect.sync(() => context.log("Could not decline an agent request."))),
        );
        const secret = event.kind === "input" && asksForSecret(data);
        yield* append(live, [
          {
            kind: "error",
            data: secret
              ? {
                  code: "secret_request",
                  message: "The agent asked for a secret. Substrate does not collect secrets.",
                }
              : {
                  code: "unsupported_request",
                  message: "The agent asked for input that Substrate cannot show.",
                },
          },
        ]);
        return;
      }
      const request: OpenRequest = {
        serverId: null,
        nativeRequestId: event.requestId,
        turnId: live.turnId,
        sessionId: live.sessionId,
        userAgentId: live.userAgentId,
        kind: event.kind,
        data,
        payload,
        live,
        timer: () => {},
        expiresAt: context.now() + blockingRequestTimeoutMs,
      };
      if (live.kind === "unattended") {
        yield* respond(request, fallbackResponse(payload)).pipe(Effect.ignore);
        yield* append(live, [
          { kind: "note", data: { text: "Denied a prompt: background work cannot ask." } },
        ]);
        return;
      }
      const entry = key(live.turnId, event.requestId);
      open.set(entry, request);
      request.timer = context.later(() => {
        if (open.get(entry) === request)
          return settle(request, fallbackResponse(payload), "expired");
      }, blockingRequestTimeoutMs);
      const input: Parameters<typeof context.server.openRequest>[0] = {
        organizationId: context.organizationId,
        turnId: live.turnId,
        epoch: live.epoch,
        kind: event.kind === "permission" ? "permission" : "question",
        mode: "blocking",
        nativeRequestId: event.requestId,
        payload,
      };
      const anchor = live.sourceMessages.at(-1);
      if (anchor) input.anchorMessageId = anchor.messageId;
      if (live.conversationId) input.conversationId = live.conversationId;
      if (live.threadId) input.threadId = live.threadId;
      const result = yield* Effect.result(runtimeCall(() => context.server.openRequest(input)));
      if (Result.isFailure(result)) {
        if (open.get(entry) === request) {
          open.delete(entry);
          request.timer();
          yield* respond(request, fallbackResponse(payload)).pipe(Effect.ignore);
        }
        yield* append(live, [
          {
            kind: "error",
            data: { code: "request_failed", message: "Could not show the request. Denied it." },
          },
        ]);
        context.progressed({ turnId: live.turnId });
        return;
      }
      const opened = result.success;
      if (open.get(entry) !== request || !turns.isLive(live)) {
        if (open.get(entry) === request) {
          open.delete(entry);
          request.timer();
        }
        yield* closeBestEffort(opened.id, "cancelled");
        return;
      }
      request.serverId = opened.id;
      yield* append(live, [
        {
          kind: "request",
          data: {
            requestId: opened.id,
            kind: event.kind === "permission" ? "permission" : "question",
          },
        },
      ]);
      turns.report(live, "waiting");
      context.progressed({ turnId: live.turnId });
    }),
    deliver: Effect.fn("agentHost.deliverAnswers")(function* () {
      const answers = yield* runtimeCall(() =>
        context.server.requestAnswers(context.organizationId),
      );
      for (const answer of answers) {
        const request = open.get(key(answer.turnId, answer.nativeRequestId));
        if (request) yield* settle(request, answer.response, "delivered");
        else yield* close(answer.requestId, "orphaned").pipe(Effect.ignore);
      }
    }),
    withdrawn: Effect.fnUntraced(function* (live: LiveTurn, nativeRequestId: string) {
      const entry = key(live.turnId, nativeRequestId);
      const request = open.get(entry);
      if (!request) return;
      open.delete(entry);
      request.timer();
      if (!request.serverId) return;
      yield* closeBestEffort(request.serverId, "cancelled");
      yield* append(live, [
        { kind: "note", data: { text: "The agent withdrew its request." } },
        { kind: "request_resolved", data: { requestId: request.serverId } },
      ]);
      if (!stillWaits(request.turnId)) turns.report(live, "running");
      context.progressed({ turnId: request.turnId });
    }),
    closeTurn: Effect.fnUntraced(function* (
      turnId: string,
      status: "cancelled" | "orphaned" = "cancelled",
    ) {
      for (const [entry, request] of open) {
        if (request.turnId !== turnId) continue;
        open.delete(entry);
        request.timer();
        if (!request.serverId) continue;
        yield* closeBestEffort(request.serverId, status);
        yield* append(request.live, [
          { kind: "request_resolved", data: { requestId: request.serverId } },
        ]).pipe(Effect.ignore);
      }
    }),
    closeOrphans: Effect.fnUntraced(function* (turn: TurnContext) {
      const events = yield* runtimeCall(() =>
        context.store.events.ofKinds(context.organizationId, turn.turnId, [
          "request",
          "request_resolved",
        ]),
      );
      const resolved = new Set(
        events.flatMap((event) =>
          event.kind === "request_resolved" ? [event.data.requestId] : [],
        ),
      );
      for (const event of events) {
        if (event.kind !== "request" || resolved.has(event.data.requestId)) continue;
        if (event.data.kind !== "permission" && event.data.kind !== "question") continue;
        const closed = yield* Effect.isSuccess(close(event.data.requestId, "orphaned"));
        if (!closed) {
          context.log("Could not close an agent request.");
          continue;
        }
        yield* append({ turnId: turn.turnId, attempt: event.attempt }, [
          { kind: "request_resolved", data: { requestId: event.data.requestId } },
        ]);
      }
    }),
    waiting() {
      return open.size > 0;
    },
    /** When the first open request expires, or Infinity with none open. */
    nextExpiry() {
      return Math.min(...[...open.values()].map((request) => request.expiresAt));
    },
    dispose() {
      for (const request of open.values()) request.timer();
      open.clear();
    },
  };
}
export type RequestBridge = ReturnType<typeof createRequestBridge>;
