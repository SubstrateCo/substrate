import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ownedBy, sessionVisibility, turnOutputs } from "../../agent-work/owner/views";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { visibleAmong, workPlace } from "../../agent-work/status/status";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { newest, newestFirstPagination, olderThan, position } from "../pagination";
import { and, desc, eq, gte, isNotNull, inArray } from "drizzle-orm";

export async function listMyWork(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  userAgentId: string,
  input: McpInput<"list_my_work">,
): Promise<McpOutput<"list_my_work">> {
  const p = newestFirstPagination(ctx.scope, "list_my_work", input);
  const time = newest(agentTurns.finishedAt);
  const rows = await ctx.db
    .select({
      turn: {
        id: agentTurns.id,
        kind: agentTurns.kind,
        status: agentTurns.status,
        outcome: agentTurns.outcome,
        finishedAt: agentTurns.finishedAt,
      },
      session: agentSessions,
    })
    .from(agentTurns)
    .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .where(
      and(
        ownedBy(agentTurns, identity),
        eq(agentTurns.userAgentId, userAgentId),
        isNotNull(agentTurns.finishedAt),
        inArray(agentTurns.status, [
          "completed",
          "cancelled",
          "interrupted",
          "needs_attention",
          "failed",
        ]),
        input.since ? gte(agentTurns.finishedAt, new Date(input.since)) : undefined,
        olderThan(p, time, agentTurns.id),
      ),
    )
    .orderBy(desc(time), desc(agentTurns.id))
    .limit(p.take);
  const page = p.page(rows, ({ turn }) => position({ id: turn.id, at: turn.finishedAt! }));
  const visible = await sessionVisibility(
    ctx.db,
    identity,
    page.items.map((row) => row.session),
  );
  const outputs = await turnOutputs(
    ctx,
    identity,
    page.items.map((row) => row.turn.id),
    visible.conversations,
  );
  const places = await visibleAmong(
    ctx.db,
    identity,
    page.items.flatMap(({ session }) => [
      session.originConversationId,
      session.destinationConversationId,
    ]),
    visible.conversations,
  );
  return {
    nextCursor: page.nextCursor,
    items: page.items.map(({ turn, session }) => {
      const shown = visible(session);
      const place = shown ? workPlace(session, turn.kind, places) : null;
      const item: McpOutput<"list_my_work">["items"][number] = {
        turnId: turn.id,
        time: turn.finishedAt!.toISOString(),
        sessionKind: session.kind,
        status: turn.status,
        outcome: turn.outcome,
        outputs: outputs.get(turn.id) ?? [],
      };
      if (place) item.place = place;
      return item;
    }),
  };
}
