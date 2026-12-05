import { connectedOrganizations } from "../../../core/connections/access";
import { organizationConnections } from "../../../core/connections/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError } from "../../../errors";
import type { Conversation } from "../access";
import { canShare, hosts, viewerOf, type Viewer } from "../policy";
import { messagingConnections, messagingSharingEvents } from "../sharing.schema";
import { and, eq, isNull } from "drizzle-orm";

export async function hasSharingConnection(
  db: DatabaseExecutor,
  conversationId: string,
  organizationId: string,
) {
  const [row] = await db
    .select()
    .from(messagingConnections)
    .innerJoin(
      organizationConnections,
      connectedOrganizations(
        messagingConnections.hostOrganizationId,
        messagingConnections.organizationId,
        false,
      ),
    )
    .where(
      and(
        eq(messagingConnections.conversationId, conversationId),
        eq(messagingConnections.organizationId, organizationId),
        isNull(messagingConnections.disconnectedAt),
      ),
    );
  return !!row;
}

export async function requireSharingManager(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  conversation: Conversation,
) {
  if (scope.actorEntityId) throw new AccessDeniedError();
  const viewer = viewerOf(scope, (await workspaceContext(db, scope)).admin);
  return checkSharingManager(db, scope, conversation, viewer);
}

export async function checkSharingManager(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  conversation: Conversation,
  viewer: Viewer,
) {
  if (viewer.agent) throw new AccessDeniedError();
  const connected =
    !hosts(conversation, viewer) &&
    (await hasSharingConnection(db, conversation.id, scope.organizationId));
  if (!canShare(conversation, viewer, connected)) throw new AccessDeniedError();
  return viewer;
}

export async function recordSharingEvents(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  conversationId: string,
  action: typeof messagingSharingEvents.$inferInsert.action,
  inputs: { targetOrganizationId?: string }[],
) {
  if (!inputs.length) return;
  await db.insert(messagingSharingEvents).values(
    inputs.map((input) => ({
      conversationId,
      organizationId: scope.organizationId,
      userId: scope.userId,
      action,
      ...input,
    })),
  );
}
