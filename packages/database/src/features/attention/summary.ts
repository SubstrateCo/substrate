import { needsYouItems } from "@substrate/contracts/agent-work/needs-you";
import type { AttentionSummary } from "@substrate/contracts/attention";

import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { queryNeedsYou } from "../agent-work/needs-you";
import { createMessagingRepository } from "../messaging/service";
import { createFeedRepository } from "../notifications/service";
import { eq } from "drizzle-orm";

export async function accountAttention(
  db: DatabaseExecutor,
  userId: string,
): Promise<AttentionSummary> {
  const memberships = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId));
  const keys = new Set<string>();
  const organizations: AttentionSummary["organizations"] = [];
  for (const { organizationId } of memberships) {
    const identity = { userId, organizationId };
    const resolved = await workspaceContext(db, identity).catch((error: Error) => {
      if (error instanceof AccessDeniedError) return null;
      throw error;
    });
    if (!resolved) continue;
    const organizationKeys = new Set<string>();
    const [messages, notifications, needsYou] = await Promise.all([
      createMessagingRepository(db, identity, resolved).unreadMessageIds(),
      createFeedRepository(resolved.context, identity).attentionKeys(),
      queryNeedsYou(db, identity),
    ]);
    for (const id of messages) organizationKeys.add(`message:${id}`);
    for (const key of notifications) organizationKeys.add(key);
    const items = needsYouItems(needsYou);
    for (const request of items.requests) organizationKeys.add(`request:${request.id}`);
    for (const turn of items.turns) organizationKeys.add(`turn:${turn.id}`);
    for (const item of items.items) organizationKeys.add(`item:${item.id}`);
    for (const agent of items.agents) organizationKeys.add(`agent:${agent.userAgentId}`);
    organizations.push({ organizationId, count: organizationKeys.size });
    for (const key of organizationKeys) keys.add(key);
  }
  return { count: keys.size, organizations };
}
