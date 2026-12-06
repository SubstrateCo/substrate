import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { SharedConversationStatus } from "@substrate/contracts/messaging/sharing";

import type { DatabaseExecutor } from "../../../core/executor";
import { organization } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { visibleConversations } from "../access";
import { activeMembers } from "../conversations/members";
import { messagingConversations } from "../schema";
import { messagingConnections } from "../sharing.schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

type ListedConversation = {
  id: string;
  name: string | null;
  kind: ConversationKind;
  hostOrganizationId: string;
};

/**
 * Adds names, partner organizations, counts and status to the shareable conversations.
 *
 * The name, participant names and counts need read access, or host admin management access.
 * Other rows, such as a private channel a partner admin is not in, show only that the channel
 * exists. A partner organization sees its own sharing state, never the state of other partners.
 */
export async function describeSharedConversations(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  admin: boolean,
  rows: ListedConversation[],
) {
  const ids = rows.map((row) => row.id);
  if (!ids.length) return [];
  const visible = new Set(
    (
      await db
        .select({ id: messagingConversations.id })
        .from(messagingConversations)
        .where(and(inArray(messagingConversations.id, ids), visibleConversations(db, scope)))
    ).map((row) => row.id),
  );
  const accessible = (row: ListedConversation) =>
    visible.has(row.id) || (admin && row.hostOrganizationId === scope.organizationId);
  const members = await activeMembers(
    db,
    rows.flatMap((row) => (accessible(row) ? [row.id] : [])),
    scope,
  );
  const connections = await db
    .select({
      conversationId: messagingConnections.conversationId,
      organizationId: messagingConnections.organizationId,
      name: organization.name,
    })
    .from(messagingConnections)
    .innerJoin(organization, eq(organization.id, messagingConnections.organizationId))
    .where(
      and(
        inArray(messagingConnections.conversationId, ids),
        isNull(messagingConnections.disconnectedAt),
      ),
    )
    .orderBy(asc(organization.name), asc(organization.id));
  const hostIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.hostOrganizationId === scope.organizationId ? [] : [row.hostOrganizationId],
      ),
    ),
  ];
  const hosts = new Map(
    (hostIds.length
      ? await db
          .select({ id: organization.id, name: organization.name })
          .from(organization)
          .where(inArray(organization.id, hostIds))
      : []
    ).map((org) => [org.id, org.name]),
  );
  return rows.map((row) => {
    const host = row.hostOrganizationId === scope.organizationId;
    const partners = host
      ? connections.filter((connection) => connection.conversationId === row.id)
      : [];
    const partnerNames = host
      ? partners.map((connection) => connection.name)
      : [hosts.get(row.hostOrganizationId)!];
    const connected = connections.some(
      (connection) =>
        connection.conversationId === row.id &&
        (host || connection.organizationId === scope.organizationId),
    );
    const status: SharedConversationStatus | null = connected ? "connected" : null;
    const people = accessible(row) ? (members.get(row.id) ?? []) : undefined;
    // A channel the viewer cannot open shows only that it exists: no name, people or count.
    const name = people ? row.name : null;
    return {
      ...row,
      name,
      accessible: !!people,
      displayName:
        name ??
        (people
          ?.filter((person) => person.userId !== scope.userId)
          .map((person) => person.name)
          .join(", ") ||
          null),
      participantCount: people?.length ?? null,
      partnerOrganizationName: partnerNames[0] ?? null,
      partnerOrganizationCount: partnerNames.length,
      status,
    };
  });
}
