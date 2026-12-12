import { mcpCall } from "../agent-tools/tools/registry.ts";
import { agentRequestResponse } from "../harness-runtime/requests.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

const id = z.uuid();

/** GET /agent-work/requests */
export const conversationRequestsInput = z.strictObject({ organizationId, conversationId: id });
/**
 * The input of every owner route that names only the workspace: GET /agent-work/needs-you and
 * /status, POST /agent-work/requests/:id/approve and /decline, GET
 * /agent-work/conversations/:id/work and /turns/:id, the turn, item and conversation commands,
 * GET /agent-work/agents/:id/routines, and DELETE /agent-work/routines/:id and
 * /subscriptions/:id.
 */
export const ownerScopeInput = z.strictObject({ organizationId });

/** POST /agent-work/turns/:id/instruct */
export const ownerInstructionInput = mcpCall.omit({ turn: true }).extend({
  organizationId,
  attempt: mcpCall.shape.turn.shape.attempt,
  expectedUserId: z.string().min(1),
});

/** The :id route parameter of every agent-work route, host routes included. */
export const workParams = z.strictObject({ id });
/** POST /agent-work/requests/:id/respond, for permissions and questions. */
export const respondRequestInput = z.strictObject({
  organizationId,
  response: agentRequestResponse,
});

/** GET /agent-work/agents/:id/activity */
export const agentActivityInput = z.strictObject({
  organizationId,
  /** nextCursor of the previous page. */
  cursor: z.string().min(3).max(80).optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  sessionKind: z.literal("routine").optional(),
});
export type AgentActivityFilters = Pick<
  z.output<typeof agentActivityInput>,
  "since" | "sessionKind"
>;
