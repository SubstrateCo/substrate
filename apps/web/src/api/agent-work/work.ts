import type {
  AgentActivityView,
  AgentActivityFilters,
  AgentConversationWorkView,
  AgentItemCommandResult,
  AgentTurnCommandResult,
  AgentWorkTurnView,
  CollaborationDecision,
} from "@substrate/contracts/agent-work";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

const routes = api["agent-work"];
const turns = routes.turns[":id"];
const items = routes.items[":id"];

/**
 * Reads a route whose result holds deep recursive JSON (such as harness usage or stored tool
 * proposals) that exceeds the type checker's comparison depth, so the caller names the result.
 */
export const readWorkResult = <T>(response: Promise<unknown>) =>
  // SAFETY: each caller names the contract type its route returns.
  readResult<T>(response as Promise<never>);

type Scoped<T> = ApiInput<T & { organizationId: string }>;

export const getAgentActivity = ({
  data: { agentId, organizationId, cursor, since, sessionKind },
  signal,
}: Scoped<{ agentId: string; cursor?: string } & AgentActivityFilters>) =>
  readWorkResult<AgentActivityView>(
    routes.agents[":id"].activity.$get(
      // The client leaves an undefined cursor out of the query string.
      { param: { id: agentId }, query: { organizationId, cursor, since, sessionKind } },
      { init: { signal } },
    ),
  );

export const getConversationWork = ({
  data: { conversationId: id, organizationId },
  signal,
}: Scoped<{ conversationId: string }>) =>
  readWorkResult<AgentConversationWorkView>(
    routes.conversations[":id"].work.$get(
      { param: { id }, query: { organizationId } },
      { init: { signal } },
    ),
  );

export const getTurn = ({
  data: { turnId: id, organizationId },
  signal,
}: Scoped<{ turnId: string }>) =>
  readWorkResult<AgentWorkTurnView>(
    turns.$get({ param: { id }, query: { organizationId } }, { init: { signal } }),
  );

export type TurnCommand = "stop" | "retry" | "dismiss" | "start-fresh";
export type ItemCommand = "send-now" | "continue" | "resend" | "discard" | "cancel-wake";

export const decideCollaboration = ({
  data: { rootId, organizationId, revision, action },
  signal,
}: Scoped<{ rootId: string; revision: number; action: CollaborationDecision }>) =>
  readResult(
    routes.collaborations[":id"].decide.$post(
      {
        param: { id: rootId },
        json: { organizationId, revision, action },
      },
      { init: { signal } },
    ),
  );

export const runTurnCommand = ({
  data: { turnId: id, command, organizationId },
  signal,
}: Scoped<{ turnId: string; command: TurnCommand }>) =>
  readWorkResult<AgentTurnCommandResult>(
    turns[command].$post({ param: { id }, json: { organizationId } }, { init: { signal } }),
  );

export const runItemCommand = ({
  data: { itemId: id, command, organizationId },
  signal,
}: Scoped<{ itemId: string; command: ItemCommand }>) =>
  readWorkResult<AgentItemCommandResult>(
    items[command].$post({ param: { id }, json: { organizationId } }, { init: { signal } }),
  );
