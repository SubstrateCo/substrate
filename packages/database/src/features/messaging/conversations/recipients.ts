import { messagingLimits } from "@substrate/contracts/messaging/input";

import {
  ensureHumanActors,
  ownedAgentActors,
} from "../../../core/actors/provisioning/provisioning";
import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import { normalizeEmail } from "../../../core/contacts/email";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import type { MemberActor } from "./members";
import { and, eq, inArray, isNull } from "drizzle-orm";

function recipientEmail(email: string) {
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes("@"))
    throw new ValidationError("An exact email address is required.");
  return normalized;
}

/**
 * Resolves emails to verified people of this organization, or of the partner organizations a
 * channel is shared with. Each person joins through their human actor in their own organization.
 * One statement reads the people and their actors; only a person's first workspace use
 * provisions an actor. An email that matches no one is rejected: people outside these
 * organizations are never invited.
 */
export async function recipients(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  emails: string[],
  partnerOrganizationIds: string[] = [],
) {
  if (emails.length > messagingLimits.recipients)
    throw new ValidationError(`At most ${messagingLimits.recipients} recipients are allowed.`);
  const normalized = [...new Set(emails.map(recipientEmail))];
  if (!normalized.length) return [];
  const organizationIds = [scope.organizationId, ...partnerOrganizationIds];
  const matches = await db
    .select({
      userId: user.id,
      email: user.email,
      organizationId: member.organizationId,
      actorId: actors.entityId,
    })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .leftJoin(
      actors,
      and(eq(actors.organizationId, member.organizationId), eq(actors.userId, user.id)),
    )
    .where(
      and(
        inArray(user.email, normalized),
        eq(user.emailVerified, true),
        inArray(member.organizationId, organizationIds),
      ),
    );
  // A person in several of these organizations joins through this one first.
  const chosen = new Map<string, (typeof matches)[number]>();
  for (const organizationId of organizationIds)
    for (const match of matches)
      if (match.organizationId === organizationId && !chosen.has(match.email))
        chosen.set(match.email, match);
  if (normalized.some((email) => !chosen.has(email)))
    throw new ValidationError(
      partnerOrganizationIds.length
        ? "Add people from your workspace or from an organization this channel is shared with."
        : "Add people from your workspace. To work with a partner, share a channel with their organization.",
    );
  const others = [...chosen.values()].filter((match) => match.userId !== scope.userId);
  const provisioned = new Map<string, string>();
  for (const organizationId of organizationIds) {
    const missing = others.filter(
      (match) => match.organizationId === organizationId && !match.actorId,
    );
    if (!missing.length) continue;
    for (const actor of await ensureHumanActors(db, {
      organizationId,
      userIds: missing.map((match) => match.userId),
    }))
      provisioned.set(`${organizationId}:${actor.userId}`, actor.entityId);
  }
  return others.map(({ userId, actorId, organizationId }): MemberActor & { userId: string } => ({
    entityId: actorId ?? provisioned.get(`${organizationId}:${userId}`)!,
    type: "human",
    userId,
    organizationId,
  }));
}

/** The owner's enabled external assistants among `ids`, by actor. */
function ownedAssistantActors(db: DatabaseExecutor, scope: SessionIdentity, ids: string[]) {
  return db
    .select({ entityId: actors.entityId })
    .from(actors)
    .innerJoin(
      externalAssistants,
      and(
        eq(externalAssistants.id, actors.externalAssistantId),
        eq(externalAssistants.organizationId, actors.organizationId),
        eq(externalAssistants.userId, scope.userId),
        eq(externalAssistants.enabled, true),
        isNull(externalAssistants.deletedAt),
      ),
    )
    .where(
      and(eq(actors.organizationId, scope.organizationId), inArray(externalAssistants.id, ids)),
    );
}

/**
 * Only the owner adds their agent or external assistant, and only an enabled one, with its actor
 * here. An ID names either one.
 */
export async function ownedAgents(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  agentIds: string[],
): Promise<MemberActor[]> {
  if (agentIds.length > messagingLimits.agents)
    throw new ValidationError(`At most ${messagingLimits.agents} agents are allowed.`);
  const requested = new Set(agentIds);
  if (!requested.size) return [];
  const owned = await ownedAgentActors(db, scope);
  const selected: { entityId: string }[] = owned.filter(
    (actor) => actor.userAgentId && requested.has(actor.userAgentId),
  );
  // Only IDs that name no agent can name an assistant, so agents alone need no other read.
  const others = [...requested].filter((id) => !owned.some((actor) => actor.userAgentId === id));
  if (others.length) selected.push(...(await ownedAssistantActors(db, scope, others)));
  if (selected.length !== requested.size) throw new AccessDeniedError();
  return selected.map((actor) => ({
    entityId: actor.entityId,
    type: "agent",
    organizationId: scope.organizationId,
  }));
}
