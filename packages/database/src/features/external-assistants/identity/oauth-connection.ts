import {
  externalProviderInfo,
  oauthProviders,
  type ExternalProvider,
} from "@substrate/contracts/external-assistants";
import { newId } from "@substrate/contracts/ids";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import {
  oauthClient,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
} from "../../../core/authentication/oauth.schema";
import { commit, effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { member, organization } from "../../../core/organizations/schema";
import { AccessDeniedError } from "../../../errors";
import { endSignalUrl } from "../receiving/receiving";
import { endEventSubscriptions } from "../wake/subscriptions";
import {
  authenticateLiveExternalAssistant,
  liveExternalAssistant,
  selectLiveExternalAssistant,
} from "./live-identity";
import { and, arrayOverlaps, eq, exists, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";

/*
 * An assistant of an OAuth provider connects when its owner allows a client on the consent page.
 * Its MCP URL is an OAuth resource (RFC 8707): a row of the plugin's `oauth_resource` table that
 * names the assistant in `metadata.assistantId`. Tokens are JWTs that live 15 minutes and cannot
 * be revoked one by one, so `external_assistants.oauth_connected_at` decides which are accepted:
 * a token must be issued at or after that instant, and NULL refuses every token. Disconnecting
 * sets it to NULL and deletes the refresh tokens and consent for the resource, so the connection
 * ends at once and the client must ask the owner again; a new consent sets a new instant, which
 * refuses every token issued before it.
 */

/** The connection fields of the settings for one assistant row. */
export function externalOAuthConnection(row: {
  provider: ExternalProvider;
  oauthConnectedAt: Date | null;
}) {
  const kind = externalProviderInfo[row.provider].join;
  return {
    kind,
    connectedAt: kind === "oauth" ? (row.oauthConnectedAt?.toISOString() ?? null) : null,
  };
}

const ofAssistant = (assistantId: string) =>
  sql`${oauthResource.metadata} ->> 'assistantId' = ${assistantId}`;

/** The resource identifiers of one assistant. Normally one: its MCP URL. */
const resourcesOf = (db: DatabaseExecutor, assistantId: string) =>
  db
    .select({ identifier: oauthResource.identifier })
    .from(oauthResource)
    .where(ofAssistant(assistantId));

/**
 * Registers the assistant's MCP URL as a resource while the assistant exists and its provider
 * connects by OAuth. Idempotent: called when the assistant is created, and again on each
 * authorization request for it, so a missing row is repaired before the provider checks it.
 * The row has exactly the columns `adminCreateOAuthResource` writes, with the plugin's defaults.
 */
export async function ensureExternalOAuthResource(
  db: DatabaseExecutor,
  input: { assistantId: string; identifier: string },
) {
  const rows = await db
    .insert(oauthResource)
    .select(
      db
        .select({
          id: sql<string>`${newId()}`.as("id"),
          identifier: sql<string>`${input.identifier}`.as("identifier"),
          name: sql<string>`${input.identifier}`.as("name"),
          accessTokenTtl: sql<null>`NULL::integer`.as("access_token_ttl"),
          refreshTokenTtl: sql<null>`NULL::integer`.as("refresh_token_ttl"),
          signingAlgorithm: sql<null>`NULL::text`.as("signing_algorithm"),
          signingKeyId: sql<null>`NULL::text`.as("signing_key_id"),
          allowedScopes: sql<null>`NULL::text[]`.as("allowed_scopes"),
          customClaims: sql<null>`NULL::jsonb`.as("custom_claims"),
          dpopBoundAccessTokensRequired: sql<boolean>`false`.as(
            "dpop_bound_access_tokens_required",
          ),
          disabled: sql<boolean>`false`.as("disabled"),
          createdAt: sql<Date>`now()`.as("created_at"),
          updatedAt: sql<Date>`now()`.as("updated_at"),
          policyVersion: sql<number>`1`.as("policy_version"),
          metadata: sql<{
            assistantId: string;
          }>`jsonb_build_object('assistantId', ${userAgents.id})`.as("metadata"),
        })
        .from(userAgents)
        .where(
          and(
            eq(userAgents.id, input.assistantId),
            isNull(userAgents.deletedAt),
            inArray(userAgents.provider, oauthProviders),
          ),
        ),
    )
    .onConflictDoNothing({ target: oauthResource.identifier })
    .returning({ id: oauthResource.id });
  return rows.length > 0;
}

/**
 * Trusted, for the MCP endpoint: the assistant an OAuth access token names, in one read. The
 * token's signature, issuer, audience (`assistantId`'s MCP URL), expiry and scope are already
 * verified; this checks that the assistant is live and its owner's (`userId` is the token's
 * subject), and that it was issued while the current connection stood. Marks the assistant seen
 * as a key call does (`authenticateLiveExternalAssistant`).
 */
export function authenticateExternalOAuth(
  db: DatabaseExecutor,
  token: { assistantId: string; userId: string; issuedAt: Date },
) {
  return authenticateLiveExternalAssistant(db, {
    via: "token",
    condition: and(
      eq(userAgents.id, token.assistantId),
      eq(userAgents.userId, token.userId),
      inArray(userAgents.provider, oauthProviders),
      isNotNull(externalAssistants.oauthConnectedAt),
      lte(externalAssistants.oauthConnectedAt, token.issuedAt),
    ),
  });
}

/** The name a client gave itself in its metadata, for the consent page. */
export async function externalOAuthClientName(db: DatabaseExecutor, clientId: string) {
  const [row] = await db
    .select({ name: oauthClient.name })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId));
  return row?.name ?? null;
}

/** Why the consent page cannot offer an assistant. Another person's looks like a missing one. */
export type ExternalConsentRefusal = "unavailable" | "off" | "not_oauth";

/**
 * The owner's assistant that a consent page asks about, with its workspace, while the owner is a
 * member of it. Read for the signed-in user only.
 */
export async function externalOAuthConsentTarget(
  db: DatabaseExecutor,
  userId: string,
  assistantId: string,
) {
  const [row] = await db
    .select({
      id: userAgents.id,
      name: userAgents.name,
      avatar: userAgents.avatarCode,
      // Only an agent of kind external is read, and it has a provider.
      provider: sql<ExternalProvider>`${userAgents.provider}`,
      enabled: userAgents.enabled,
      workspaceName: organization.name,
    })
    .from(userAgents)
    .innerJoin(organization, eq(organization.id, userAgents.organizationId))
    .innerJoin(
      member,
      and(eq(member.organizationId, userAgents.organizationId), eq(member.userId, userId)),
    )
    .where(
      and(
        eq(userAgents.id, assistantId),
        eq(userAgents.kind, "external"),
        eq(userAgents.userId, userId),
        isNull(userAgents.deletedAt),
      ),
    );
  if (!row) return { refused: "unavailable" as const };
  if (externalProviderInfo[row.provider].join !== "oauth") return { refused: "not_oauth" as const };
  if (!row.enabled) return { refused: "off" as const };
  const { enabled: _, workspaceName, ...assistant } = row;
  return { refused: undefined, assistant, workspaceName };
}

const changed = (tx: DatabaseExecutor, userId: string) =>
  effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });

/**
 * Records the owner's consent after the provider accepted it: links the client to the resource
 * and starts the connection if none stands. A standing connection keeps its instant, so a client
 * that asks again does not cut off its own live tokens. The owner's settings refresh by hint.
 */
export function recordExternalOAuthConsent(
  db: DatabaseExecutor,
  input: { userId: string; assistantId: string; clientId: string; identifier: string },
) {
  return commit(db, async (tx) => {
    const [row] = await selectLiveExternalAssistant(tx, {}).where(
      liveExternalAssistant(
        and(
          eq(userAgents.id, input.assistantId),
          eq(userAgents.userId, input.userId),
          inArray(userAgents.provider, oauthProviders),
        ),
      ),
    );
    if (!row) throw new AccessDeniedError();
    await ensureExternalOAuthResource(tx, input);
    await tx
      .insert(oauthClientResource)
      .values({
        id: newId(),
        clientId: input.clientId,
        resourceId: input.identifier,
        createdAt: new Date(),
      })
      .onConflictDoNothing();
    // Whole seconds of this server's clock, which also sets each token's `iat`: a token issued
    // right after this consent must not look older than it. A new connection is not seen yet, so
    // its first call announces it as a new key's does.
    await tx
      .update(externalAssistants)
      .set({ oauthConnectedAt: new Date(Math.floor(Date.now() / 1000) * 1000), lastSeenAt: null })
      .where(
        and(
          eq(externalAssistants.userAgentId, input.assistantId),
          isNull(externalAssistants.oauthConnectedAt),
        ),
      );
    changed(tx, input.userId);
    return null;
  });
}

/**
 * Ends every grant of the owner for the assistant's resources: refresh tokens (their opaque
 * access tokens go with them by cascade), and the resources in stored consents, so the provider
 * asks the owner again. JWT access tokens are refused through `oauth_connected_at`.
 */
async function endExternalOAuthGrants(tx: DatabaseExecutor, userId: string, assistantId: string) {
  const identifiers = sql`ARRAY(${resourcesOf(tx, assistantId)})`;
  await tx
    .delete(oauthRefreshToken)
    .where(
      and(
        eq(oauthRefreshToken.userId, userId),
        arrayOverlaps(oauthRefreshToken.resources, identifiers),
      ),
    );
  await tx
    .delete(oauthConsent)
    .where(
      and(
        eq(oauthConsent.userId, userId),
        sql`${oauthConsent.resources} <@ ${identifiers}`,
        arrayOverlaps(oauthConsent.resources, identifiers),
      ),
    );
  await tx
    .update(oauthConsent)
    .set({
      resources: sql`ARRAY(SELECT r FROM unnest(${oauthConsent.resources}) r WHERE r <> ALL(${identifiers}))`,
      updatedAt: new Date(),
    })
    .where(
      and(eq(oauthConsent.userId, userId), arrayOverlaps(oauthConsent.resources, identifiers)),
    );
}

/**
 * The owner's Disconnect: refuses the assistant's tokens at once and ends its grants. The
 * resource stays, so the client can ask again.
 */
export function disconnectExternalOAuth(
  db: DatabaseExecutor,
  input: { userId: string; organizationId: string; assistantId: string },
) {
  return commit(db, async (tx) => {
    const [row] = await tx
      .update(externalAssistants)
      .set({ oauthConnectedAt: null, lastSeenAt: null })
      .where(
        and(
          eq(externalAssistants.userAgentId, input.assistantId),
          exists(
            tx
              .select({ id: userAgents.id })
              .from(userAgents)
              .where(
                and(
                  eq(userAgents.id, input.assistantId),
                  eq(userAgents.userId, input.userId),
                  eq(userAgents.organizationId, input.organizationId),
                  isNull(userAgents.deletedAt),
                ),
              ),
          ),
        ),
      )
      .returning({ id: externalAssistants.userAgentId });
    if (!row) throw new AccessDeniedError();
    await endExternalOAuthGrants(tx, input.userId, row.id);
    await endSignalUrl(tx, row.id, "credential_replaced");
    await endEventSubscriptions(tx, row.id, "revoked");
    changed(tx, input.userId);
    return null;
  });
}

/**
 * For removal, in its transaction: ends the grants and deletes the assistant's resources, with
 * their client links (cascade). The removed assistant's tokens are refused by the identity read.
 */
export async function removeExternalOAuthConnection(
  tx: DatabaseExecutor,
  userId: string,
  assistantId: string,
) {
  await endExternalOAuthGrants(tx, userId, assistantId);
  await tx.delete(oauthResource).where(ofAssistant(assistantId));
}
