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
import { localToday } from "../notifications/preferences/preferences";
import { createFeedRepository } from "../notifications/service";
import { taskCompletions } from "../tasks/completions";
import { listDueTasks } from "../tasks/queries/attention";
import { desc } from "drizzle-orm";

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
      const [updates, tasks, routines, sharing, workspaces, accessRequests] = await Promise.all([
        createFeedRepository(ctx, identity).groups({
          filter: "unread",
          direct: true,
          limit: listLimit,
        }),
        listDueTasks(ctx, today, listLimit),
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
      const completions = await taskCompletions(ctx, tasks);
      const work = tasks.map((task) => ({
        completion: completions.get(task.entityId) ?? null,
        entityType: "task" as const,
        entityId: task.entityId,
        title: task.title,
        dueDate: task.dueDate,
        location: task.projectEntityId,
        context: task.projectName,
      }));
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
