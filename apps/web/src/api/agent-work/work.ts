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
 * Reads a route whose result holds turn usage. Hono's parsed JSON of the harness usage type is
 * too deep for the type checker to compare, so the caller names the result.
 */
const read = <T>(response: Promise<unknown>) =>
  // SAFETY: each caller names the contract type its route returns.
  readResult<T>(response as Promise<never>);

type Scoped<T> = ApiInput<T & { organizationId: string }>;

export const clarifyRecipients = ({
  data: { messageId, organizationId, actorIds },
}: Scoped<{ messageId: string; actorIds: string[] }>) =>
  read<null>(
    routes.messages[":id"].recipients.$post({
      param: { id: messageId },
      json: { organizationId, actorIds },
    }),
  );

export const getAgentActivity = ({
  data: { agentId, organizationId, cursor, since, sessionKind },
  signal,
}: Scoped<{ agentId: string; cursor?: string } & AgentActivityFilters>) =>
  read<AgentActivityView>(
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
  read<AgentConversationWorkView>(
    routes.conversations[":id"].work.$get(
      { param: { id }, query: { organizationId } },
      { init: { signal } },
    ),
  );

export const getTurn = ({
  data: { turnId: id, organizationId },
  signal,
}: Scoped<{ turnId: string }>) =>
  read<AgentWorkTurnView>(
    turns.$get({ param: { id }, query: { organizationId } }, { init: { signal } }),
  );

export type TurnCommand = "stop" | "retry" | "dismiss" | "start-fresh";
export type ItemCommand = "send-now" | "continue" | "resend" | "discard" | "cancel-wake";

export const decideCollaboration = ({
  data: { rootId, organizationId, revision, action },
  signal,
}: Scoped<{ rootId: string; revision: number; action: CollaborationDecision }>) =>
  read<null>(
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
  read<AgentTurnCommandResult>(
    turns[command].$post({ param: { id }, json: { organizationId } }, { init: { signal } }),
  );

export const runItemCommand = ({
  data: { itemId: id, command, organizationId },
  signal,
}: Scoped<{ itemId: string; command: ItemCommand }>) =>
  read<AgentItemCommandResult>(
    items[command].$post({ param: { id }, json: { organizationId } }, { init: { signal } }),
  );
