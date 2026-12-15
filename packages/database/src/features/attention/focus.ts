import { userAgents } from "../../core/actors/user-agents.schema";
import { incomingConnectionRequests } from "../../core/connections/invitations";
import { connectionInvitations } from "../../core/connections/schema";
import { invitation, organization } from "../../core/organizations/schema";
import { pendingWorkspaceInvitations } from "../../core/organizations/user-invitations";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { accessRequestRepository } from "../access-requests/repository";
import { routinesAwaitingApproval } from "../agent-work/routines/awaiting-approval";
import { agentRoutines } from "../agent-work/routines/routines.schema";
import { overdueDeals } from "../crm/deals/owned";
import { dealHeader } from "../crm/deals/record";
import { crmDeals } from "../crm/schema";
import { localToday } from "../notifications/preferences/preferences";
import { createFeedRepository } from "../notifications/service";
import { listDueTasks } from "../tasks/queries/attention";
import { asc, desc } from "drizzle-orm";

/** Each Focus section lists at most this many rows. */
const listLimit = 100;

/**
 * The rows of a workspace's Focus that are not agent work, which the Needs you list shows. They
 * come from the same sources that `accountAttention` counts, so each row is one counted key.
 */
export function createFocusRepository(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  admin: boolean,
) {
  const { db } = ctx;
  return {
    async list() {
      if (identity.actorEntityId) throw new AccessDeniedError();
      const today = localToday(identity.userId);
      const [updates, tasks, deals, routines, sharing, workspaces, accessRequests] =
        await Promise.all([
          createFeedRepository(ctx, identity).groups({
            filter: "unread",
            direct: true,
            limit: listLimit,
          }),
          listDueTasks(ctx, today, listLimit),
          overdueDeals(ctx, today, {
            entityId: crmDeals.entityId,
            title: dealHeader.title,
            dueDate: crmDeals.expectedCloseDate,
          })
            .orderBy(asc(crmDeals.expectedCloseDate), asc(crmDeals.entityId))
            .limit(listLimit),
          routinesAwaitingApproval(db, identity.userId, [identity.organizationId], {
            id: agentRoutines.id,
            name: agentRoutines.name,
            agent: { id: userAgents.id, name: userAgents.name },
          })
            .orderBy(desc(agentRoutines.updatedAt), desc(agentRoutines.id))
            .limit(listLimit),
          admin
            ? incomingConnectionRequests(db, identity, {
                id: connectionInvitations.id,
                organizationName: organization.name,
                expiresAt: connectionInvitations.expiresAt,
              })
                .orderBy(desc(connectionInvitations.createdAt))
                .limit(listLimit)
            : [],
          pendingWorkspaceInvitations(db, identity.userId, {
            id: invitation.id,
            organizationId: invitation.organizationId,
            organizationName: organization.name,
            expiresAt: invitation.expiresAt,
          })
            .orderBy(desc(invitation.createdAt))
            .limit(listLimit),
          accessRequestRepository(ctx).list(),
        ]);
      const work = [
        ...tasks.map((task) => ({
          entityType: "task" as const,
          entityId: task.entityId,
          title: task.title,
          dueDate: task.dueDate,
          location: task.projectEntityId,
          context: task.projectName,
        })),
        ...deals.map((deal) => ({
          entityType: "deal" as const,
          entityId: deal.entityId,
          title: deal.title,
          dueDate: deal.dueDate,
          location: null,
          context: null,
        })),
      ].toSorted((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
      // A record that is due and newly assigned is one row: its due row.
      const due = new Set(work.map((row) => `entity:${row.entityId}`));
      return {
        updates: updates.items.filter((item) => !due.has(item.groupKey)),
        work,
        routines,
        accessRequests,
        invitations: [
          ...sharing.map((row) => ({ kind: "sharing" as const, organizationId: null, ...row })),
          ...workspaces.map((row) => ({ kind: "workspace" as const, ...row })),
        ],
      };
    },
  };
}
