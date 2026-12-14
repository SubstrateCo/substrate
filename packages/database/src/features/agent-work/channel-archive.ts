import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../core/repository-context";
import { claimableStatuses } from "./queue/items";
import { agentSessions } from "./queue/sessions.schema";
import { agentWorkItems } from "./queue/work-items.schema";
import { and, eq, inArray, or } from "drizzle-orm";

/** Archive holds queued work; restore wakes its owners' home hosts to claim it again. */
export async function hintChannelWork(ctx: RepositoryContext, conversationId: string) {
  const owners = await ctx.db
    .selectDistinct({
      userId: agentSessions.ownerUserId,
      organizationId: agentSessions.organizationId,
    })
    .from(agentSessions)
    .innerJoin(agentWorkItems, eq(agentWorkItems.sessionId, agentSessions.id))
    .where(
      and(
        or(
          eq(agentSessions.originConversationId, conversationId),
          eq(agentSessions.destinationConversationId, conversationId),
        ),
        inArray(agentWorkItems.status, claimableStatuses),
      ),
    );
  for (const owner of owners)
    ctx.effects.hint({
      audience: realtimeKeys.user(owner.userId),
      domain: "agent-work",
      workOrganizationId: owner.organizationId,
    });
}
