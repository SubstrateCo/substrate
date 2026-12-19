import {
  agentRequestDelivery,
  agentRequestStatuses,
  agentSourcesResult,
  proposalOutcome,
  type sourcesInput,
} from "@substrate/contracts/agent-work";
import type { HarnessCatalog } from "@substrate/contracts/agents";
import {
  createCompatibilityFetch,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

import type { AgentWorkServer } from "../ports.ts";
import { AgentWorkOutageError, agentWorkFailure } from "../runtime/failures.ts";
import type { AgentWorkFailure } from "../runtime/failures.ts";
import { runtimeCall, runRuntime, type RuntimeWorkError } from "../runtime/work.ts";
import { Effect } from "effect";
import { z } from "zod";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const id = z.string().min(1);
/** A thread page entry: the host compares it with its cursor and reads bodies as sources. */
const threadMessageSchema = z.object({ id, createdAt: z.string() });
export type ThreadMessage = z.output<typeof threadMessageSchema>;

const result = z.union([
  z.object({ success: z.literal(true), data: z.unknown() }),
  z.object({
    success: z.literal(false),
    error: z.object({
      code: z.string(),
      message: z.string().optional(),
      retryAfterSeconds: z.number().nonnegative().optional(),
    }),
  }),
]);

const agentRequestState = z.object({
  status: z.enum(agentRequestStatuses),
  outcome: proposalOutcome.nullable(),
});
export type AgentRequestState = z.output<typeof agentRequestState>;

const deniedCodes = new Set(["UNAUTHENTICATED", "FORBIDDEN", "WORKSPACE_CHANGED"]);

export type ServerCall = <T extends z.ZodType>(
  path: string,
  body: z.core.util.JSONType | undefined,
  schema: T,
  method?: string,
) => Promise<z.output<T>>;

interface ServerOptions {
  backend: string;
  fetchAPI: Fetch;
  /** The server denied a call: the session or the membership may have changed. */
  onDenied?: () => void;
  onIncompatible?: (policy: CompatibilityPolicy) => void;
  blocked?: () => CompatibilityPolicy | null;
}

export function createServerCall(options: ServerOptions): ServerCall {
  const request = createServerRequest(options);
  return (path, body, schema, method) => runRuntime(request(path, body, schema, method));
}

/** One deadline covers both fetching the headers and reading the response body. */
export function createServerRequest(options: ServerOptions) {
  const fetchAPI = createCompatibilityFetch(
    (input, init) =>
      options.fetchAPI(input instanceof Request ? input.url : input.toString(), init ?? {}),
    options,
  );
  return Effect.fn("agentHost.serverRequest")(function* <T extends z.ZodType>(
    path: string,
    body: z.core.util.JSONType | undefined,
    schema: T,
    method = "POST",
  ): Effect.fn.Return<z.output<T>, RuntimeWorkError | AgentWorkFailure> {
    const json = yield* Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* runtimeCall(() =>
        fetchAPI(new URL(`/api/v1${path}`, options.backend).href, {
          method,
          headers: { "content-type": "application/json" },
          body: method === "GET" ? undefined : JSON.stringify(body),
          redirect: "error",
          signal,
        }),
      );
      return yield* runtimeCall(() => response.json()).pipe(
        Effect.catch(() => Effect.succeed(null)),
      );
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: 30_000,
        orElse: () =>
          Effect.fail(
            new AgentWorkOutageError({
              code: "TIMEOUT",
              message: "Agent work server request timed out.",
            }),
          ),
      }),
    );
    const parsed = result.safeParse(json);
    if (!parsed.success) return yield* agentWorkFailure("INVALID_RESPONSE", path);
    if (!parsed.data.success) {
      if (deniedCodes.has(parsed.data.error.code)) options.onDenied?.();
      return yield* agentWorkFailure(
        parsed.data.error.code,
        parsed.data.error.message,
        parsed.data.error.retryAfterSeconds,
      );
    }
    const data = schema.safeParse(parsed.data.data);
    if (!data.success) return yield* agentWorkFailure("INVALID_RESPONSE", path);
    return data.data;
  });
}

export function createAgentWorkServer(options: {
  call: ServerCall;
  installationId: string;
  catalog: () => Promise<HarnessCatalog>;
}): AgentWorkServer {
  const { call } = options;
  const device = (organizationId: string) => ({
    organizationId,
    installationId: options.installationId,
  });
  const ignored = z.unknown().transform(() => undefined);

  return {
    register(input) {
      return call(
        "/agent-work/device/register",
        {
          installationId: options.installationId,
          name: input.name.slice(0, 200) || "Desktop",
          platform: input.platform.slice(0, 40) || "desktop",
        },
        ignored,
      );
    },
    heartbeat() {
      return call(
        "/agent-work/device/heartbeat",
        { installationId: options.installationId },
        ignored,
      );
    },
    catalog() {
      return runRuntime(
        runtimeCall(options.catalog).pipe(
          Effect.map((catalog) => {
            const home = new Set(
              catalog.runSettings
                .filter((settings) => settings.homeDevice?.current === true)
                .map((settings) => settings.agentId),
            );
            return catalog.agents.map((agent) => ({
              id: agent.id,
              organizationId: agent.organizationId,
              name: agent.name,
              instructions: agent.instructions,
              harness: agent.harness,
              enabled: agent.enabled,
              disabledApps: agent.disabledApps,
              home: home.has(agent.id),
            }));
          }),
        ),
      );
    },
    sources(organizationId, messageIds) {
      if (!messageIds.length) return Promise.resolve({ messages: [], inaccessible: [] });
      const input: z.input<typeof sourcesInput> = { ...device(organizationId), messageIds };
      return call("/agent-work/device/sources", input, agentSourcesResult);
    },
    threadMessages(organizationId, conversationId, threadId, beforeMessageId) {
      const query = new URLSearchParams({ organizationId, conversationId, threadId });
      if (beforeMessageId) query.set("beforeMessageId", beforeMessageId);
      return call(
        `/messaging/host/messages?${query.toString()}`,
        undefined,
        z.array(threadMessageSchema),
        "GET",
      );
    },
    openRequest(input) {
      return call(
        "/agent-work/device/requests",
        { ...input, installationId: options.installationId },
        z.object({ id, status: z.enum(agentRequestStatuses) }),
      );
    },
    closeRequest(organizationId, requestId, status) {
      return call(
        "/agent-work/device/requests/close",
        { ...device(organizationId), requestId, status },
        ignored,
      );
    },
    requestAnswers(organizationId) {
      return call(
        "/agent-work/device/requests/answers",
        device(organizationId),
        z.array(agentRequestDelivery),
      );
    },
    requestStatus(organizationId, requestId) {
      const query = new URLSearchParams(device(organizationId));
      return call(
        `/agent-work/device/requests/${encodeURIComponent(requestId)}?${query.toString()}`,
        undefined,
        agentRequestState,
        "GET",
      );
    },
  };
}
