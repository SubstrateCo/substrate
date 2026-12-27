import { agentRequestResponse } from "../harness-runtime/requests.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

const id = z.uuid();

/** Input for owner routes that require only the workspace ID. */
export const ownerScopeInput = z.strictObject({ organizationId });
export const collaborationDecisionInput = z.strictObject({
  organizationId,
  revision: z.number().int().nonnegative(),
  action: z.enum(["continue", "stop"]),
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
