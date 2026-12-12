import {
  agentRequestDelivery,
  agentRequestStatuses,
  agentSourcesResult,
  proposalOutcome,
  type sourcesInput,
} from "@substrate/contracts/agent-work";
import type { AgentCatalog } from "@substrate/contracts/agents";
import {
  createCompatibilityFetch,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

import type { AgentWorkServer } from "../ports.ts";
import { AgentWorkOutageError, agentWorkFailure } from "../runtime/failures.ts";
import { runtimeCall, runRuntime, RuntimeWorkError } from "../runtime/work.ts";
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

/** One parsed API call. A failure keeps the server's error code. */
export function createServerCall(options: {
  backend: string;
  fetchAPI: Fetch;
  /** The server denied a call: the session or the membership may have changed. */
  onDenied?: () => void;
  onIncompatible?: (policy: CompatibilityPolicy) => void;
  blocked?: () => CompatibilityPolicy | null;
}): ServerCall {
  const fetchAPI = createCompatibilityFetch(
    (input, init) =>
      options.fetchAPI(input instanceof Request ? input.url : input.toString(), init ?? {}),
    options,
  );
  return (path, body, schema, method = "POST") =>
    runRuntime(
      Effect.gen(function* () {
        const signal = AbortSignal.timeout(30_000);
        const json = yield* runtimeCall(() =>
          fetchAPI(new URL(`/api/v1${path}`, options.backend).href, {
            method,
            headers: { "content-type": "application/json" },
            body: method === "GET" ? undefined : JSON.stringify(body),
            redirect: "error",
            signal,
          }),
        ).pipe(
          Effect.flatMap((response) =>
            runtimeCall(() => response.json()).pipe(
              Effect.catch((error) => (signal.aborted ? Effect.fail(error) : Effect.succeed(null))),
            ),
          ),
          Effect.mapError((error) =>
            signal.aborted
              ? new AgentWorkOutageError({
                  code: "TIMEOUT",
                  message: "Agent work server request timed out.",
                  cause: error instanceof RuntimeWorkError ? error.cause : error,
                })
              : error,
          ),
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
      }),
    );
}

export function createAgentWorkServer(options: {
  call: ServerCall;
  installationId: string;
  catalog: () => Promise<AgentCatalog>;
}): AgentWorkServer {
  const { call } = options;
  const device = (organizationId: string) => ({
    organizationId,
    installationId: options.installationId,
  });
  const ignored = z.unknown();

  return {
    async register(input) {
      await call(
        "/agent-work/device/register",
        {
          installationId: options.installationId,
          name: input.name.slice(0, 200) || "Desktop",
          platform: input.platform.slice(0, 40) || "desktop",
        },
        ignored,
      );
    },
    async heartbeat() {
      await call(
        "/agent-work/device/heartbeat",
        { installationId: options.installationId },
        ignored,
      );
    },
    async catalog() {
      const catalog = await options.catalog();
      const home = new Set(
        catalog.runSettings
          .filter((settings) => settings.homeDevice?.current === true)
          .map((settings) => settings.agentId),
      );
      return catalog.agents.map((agent) => ({
        id: agent.id,
        organizationId: agent.organizationId,
        name: agent.name,
        harness: agent.harness,
        enabled: agent.enabled,
        disabledApps: agent.disabledApps,
        home: home.has(agent.id),
      }));
    },
    async sources(organizationId, messageIds) {
      if (!messageIds.length) return { messages: [], inaccessible: [] };
      const input: z.input<typeof sourcesInput> = { ...device(organizationId), messageIds };
      return call("/agent-work/device/sources", input, agentSourcesResult);
    },
    async threadMessages(organizationId, conversationId, threadId, beforeMessageId) {
      const query = new URLSearchParams({ organizationId, conversationId, threadId });
      if (beforeMessageId) query.set("beforeMessageId", beforeMessageId);
      return call(
        `/messaging/host/messages?${query.toString()}`,
        undefined,
        z.array(threadMessageSchema),
        "GET",
      );
    },
    async openRequest(input) {
      return call(
        "/agent-work/device/requests",
        { ...input, installationId: options.installationId },
        z.object({ id, status: z.enum(agentRequestStatuses) }),
      );
    },
    async closeRequest(organizationId, requestId, status) {
      await call(
        "/agent-work/device/requests/close",
        { ...device(organizationId), requestId, status },
        ignored,
      );
    },
    async requestAnswers(organizationId) {
      return call(
        "/agent-work/device/requests/answers",
        device(organizationId),
        z.array(agentRequestDelivery),
      );
    },
    async requestStatus(organizationId, requestId) {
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
