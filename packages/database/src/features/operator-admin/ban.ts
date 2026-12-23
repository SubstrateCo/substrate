import type { OperatorBanImpact } from "@substrate/contracts/operator";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { rootTypesWithSharing } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { apikey } from "../../core/authentication/api-keys.schema";
import {
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
} from "../../core/authentication/oauth.schema";
import { account, session, user } from "../../core/authentication/schema";
import { commit, effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { ConflictError, postgresErrorCode, ValidationError } from "../../errors";
import { cancelAgentRequests } from "../agent-work/requests/decisions";
import { endDeletedAgentWork } from "../agent-work/turns/stop";
import { calendars } from "../calendar/schema";
import { endExternalConnection } from "../external-assistants/identity/repository";
import {
  managedMcpConnections,
  managedMcpGrants,
  managedMcpOAuthStates,
} from "../mcp-connections/schema";
import { revokeMeetingParticipation } from "../meetings/repository";
import { endParticipation } from "../messaging/conversations/members";
import { messagingParticipants } from "../messaging/schema";
import { operatorUser } from "./directory";
import { and, count, eq, inArray, sql } from "drizzle-orm";

const ownedRootTypes = rootTypesWithSharing("grants").filter(
  (type) => type !== "actor" && type !== "calendar",
);

export async function operatorBanImpact(
  db: DatabaseExecutor,
  userId: string,
): Promise<OperatorBanImpact | null> {
  const person = await operatorUser(db, userId);
  if (!person) return null;
  const blockers: string[] = [];
  const [identity] = await db.select({ role: user.role }).from(user).where(eq(user.id, userId));
  if (identity?.role?.split(",").includes("operator"))
    blockers.push("An operator account cannot be banned here.");
  const owners = await db.execute<{ name: string }>(sql`
    SELECT o.name FROM member m JOIN organization o ON o.id = m.organization_id
    WHERE m.user_id = ${userId} AND 'owner' = ANY(string_to_array(m.role, ','))
      AND NOT EXISTS (
        SELECT 1 FROM member other JOIN "user" u ON u.id = other.user_id
        JOIN actors a ON a.organization_id = other.organization_id AND a.user_id = u.id
        JOIN entities ae ON ae.organization_id = a.organization_id AND ae.entity_id = a.entity_id
        WHERE other.organization_id = m.organization_id AND other.user_id <> ${userId}
          AND 'owner' = ANY(string_to_array(other.role, ','))
          AND u.banned IS NOT TRUE AND u.email_verified AND a.disabled_at IS NULL
          AND ae.deleted_at IS NULL
      )`);
  for (const owner of owners)
    blockers.push(`Transfer organization ownership first: ${owner.name}.`);
  const resources = await db.execute<{ blocked: number }>(sql`
    SELECT 1 AS blocked FROM entities e JOIN entity_grants g
      ON g.organization_id = e.organization_id AND g.entity_id = e.entity_id
    JOIN actors a ON a.organization_id = g.organization_id AND a.entity_id = g.actor_entity_id
    WHERE a.user_id = ${userId} AND g.level = 'owner' AND e.deleted_at IS NULL
      AND e.entity_type IN (${sql.join(
        ownedRootTypes.map((type) => sql`${type}`),
        sql`, `,
      )})
      AND NOT EXISTS (
        SELECT 1 FROM entity_grants other
        JOIN actors oa ON oa.organization_id = other.organization_id AND oa.entity_id = other.actor_entity_id
        JOIN "user" u ON u.id = oa.user_id
        JOIN entities ae ON ae.organization_id = oa.organization_id AND ae.entity_id = oa.entity_id
        JOIN member m ON m.organization_id = oa.organization_id AND m.user_id = u.id
        WHERE other.organization_id = g.organization_id AND other.entity_id = g.entity_id
          AND other.level = 'owner' AND u.id <> ${userId}
          AND u.banned IS NOT TRUE AND u.email_verified AND oa.disabled_at IS NULL
          AND ae.deleted_at IS NULL
      ) LIMIT 1`);
  if (resources.length)
    blockers.push(
      "Transfer or delete resources with no other active owner before banning this user.",
    );
  const connections = await db
    .select({ id: managedMcpConnections.id })
    .from(managedMcpConnections)
    .where(
      and(
        eq(managedMcpConnections.ownerUserId, userId),
        eq(managedMcpConnections.tier, "workspace"),
      ),
    )
    .limit(1);
  if (connections.length)
    blockers.push("Transfer or disconnect this user's workspace integrations first.");
  const [agents] = await db
    .select({ count: count() })
    .from(userAgents)
    .where(eq(userAgents.userId, userId));
  const [ownedCalendars] = await db
    .select({ count: count() })
    .from(calendars)
    .where(eq(calendars.ownerUserId, userId));
  return { user: person, blockers, agents: agents!.count, calendars: ownedCalendars!.count };
}

export async function banOperatorUser(
  db: DatabaseExecutor,
  input: {
    operatorUserId: string;
    userId: string;
    confirmation: string;
    reason: string;
  },
) {
  try {
    return await db.transaction(
      (tx) =>
        commit(tx, async (write) => {
          if (input.userId === input.operatorUserId)
            throw new ValidationError("You cannot ban yourself.");
          const impact = await operatorBanImpact(write, input.userId);
          if (!impact) throw new ValidationError("User not found.");
          if (input.confirmation !== impact.user.email)
            throw new ValidationError("The email confirmation does not match.");
          if (impact.blockers.length) throw new ValidationError(impact.blockers.join(" "));
          const now = new Date();
          await write
            .update(user)
            .set({ banned: true, banReason: input.reason, banExpires: null, updatedAt: now })
            .where(eq(user.id, input.userId));
          const ownedAgents = await write
            .select()
            .from(userAgents)
            .where(eq(userAgents.userId, input.userId));
          await write
            .update(userAgents)
            .set({ enabled: false })
            .where(eq(userAgents.userId, input.userId));
          for (const agent of ownedAgents) {
            await endDeletedAgentWork(write, agent.id);
            await cancelAgentRequests(write, {
              userAgentId: agent.id,
              userId: input.userId,
              organizationId: agent.organizationId,
            });
            if (agent.kind === "external") await endExternalConnection(write, agent);
          }
          const people = await write
            .select({ id: actors.entityId, organizationId: actors.organizationId })
            .from(actors).where(sql`${actors.userId} = ${input.userId} OR ${actors.userAgentId} IN (
          SELECT id FROM user_agents WHERE user_id = ${input.userId})`);
          for (const person of people) await revokeMeetingParticipation(write, person.id);
          if (people.length) {
            const ids = people.map((person) => person.id);
            await endParticipation(write, inArray(messagingParticipants.actorEntityId, ids));
            await write
              .update(actors)
              .set({ disabledAt: now })
              .where(inArray(actors.entityId, ids));
            for (const person of people)
              effectsFor(write).hint({
                audience: realtimeKeys.organization(person.organizationId),
                domain: "access",
              });
          }
          await write
            .update(calendars)
            .set({
              syncStatus: "paused",
              nextSyncAt: null,
              syncLeaseToken: null,
              syncLeaseExpiresAt: null,
            })
            .where(eq(calendars.ownerUserId, input.userId));
          await write.delete(session).where(eq(session.userId, input.userId));
          await write.delete(apikey).where(eq(apikey.referenceId, input.userId));
          await write.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, input.userId));
          await write.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, input.userId));
          await write.delete(oauthConsent).where(eq(oauthConsent.userId, input.userId));
          await write
            .update(account)
            .set({
              accessToken: null,
              refreshToken: null,
              idToken: null,
              accessTokenExpiresAt: null,
              refreshTokenExpiresAt: null,
            })
            .where(eq(account.userId, input.userId));
          await write
            .delete(managedMcpOAuthStates)
            .where(eq(managedMcpOAuthStates.userId, input.userId));
          await write
            .update(managedMcpGrants)
            .set({
              encryptedGrant: null,
              refreshLeaseId: null,
              refreshLeaseExpiresAt: null,
              version: sql`${managedMcpGrants.version} + 1`,
            })
            .where(eq(managedMcpGrants.userId, input.userId));
          await write
            .update(managedMcpConnections)
            .set({
              encryptedSecret: null,
              revision: sql`${managedMcpConnections.revision} + 1`,
            })
            .where(eq(managedMcpConnections.ownerUserId, input.userId));
          effectsFor(write).hint({ audience: realtimeKeys.user(input.userId), domain: "session" });
          return null;
        }),
      { isolationLevel: "serializable" },
    );
  } catch (error) {
    if (error instanceof Error && postgresErrorCode(error) === "40001")
      throw new ConflictError("Account ownership changed. Review the user and try again.");
    throw error;
  }
}
