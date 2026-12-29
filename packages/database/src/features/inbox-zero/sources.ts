import {
  defaultInboxConfig,
  type InboxConfig,
  type InboxSource,
} from "@substrate/contracts/inbox-zero";

import { permissionActorEntityId } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { entities } from "../../core/entities/schema";
import { entityAppsEnabled } from "../../core/permissions/app-visibility";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { messagingConversations } from "../messaging/schema";
import { inboxChannelReadable } from "./channel-access";
import { inboxZeroConfigs, inboxZeroSources } from "./schema";
import { and, asc, eq, exists, isNull, or, sql, type SQLWrapper } from "drizzle-orm";

/** Agents use only their authenticated owner's personal workspace settings. */
export async function inboxOwner(ctx: RepositoryContext): Promise<string> {
  const actor = await ctx.requireActiveActor();
  if (actor.type === "human") return actor.entityId;
  const [owner] = await ctx.db
    .select({ entityId: actors.entityId })
    .from(actors)
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.entityId, permissionActorEntityId(ctx.scope)),
        eq(actors.type, "human"),
      ),
    );
  if (!owner) throw new AccessDeniedError();
  await ctx.requireActiveActor(owner.entityId);
  return owner.entityId;
}

export function inboxOwned(
  ctx: RepositoryContext,
  ownerId: string,
  table: typeof inboxZeroConfigs | typeof inboxZeroSources,
) {
  return and(eq(table.organizationId, ctx.scope.organizationId), eq(table.actorEntityId, ownerId));
}

/** Both the caller and the owner must be able to read the source now. */
export function inboxSourceReadable(
  ctx: RepositoryContext,
  ownerId: string,
  source: {
    kind: string | SQLWrapper;
    projectEntityId: string | SQLWrapper | null;
    conversationId: string | SQLWrapper | null;
  } = inboxZeroSources,
) {
  const owner = RepositoryContext.forRead(ctx.db, {
    organizationId: ctx.scope.organizationId,
    actorEntityId: ownerId,
  });
  return or(
    and(
      eq(sql`${source.kind}`, "tasks"),
      entityAppsEnabled(ctx.scope.organizationId, sql`'task'::entity_type`, ctx.scope.disabledApps),
      entityAppsEnabled(ctx.scope.organizationId, sql`'task'::entity_type`),
      or(
        sql`${source.projectEntityId}::uuid IS NULL`,
        exists(
          ctx.db
            .select({ id: entities.entityId })
            .from(entities)
            .where(
              and(
                eq(entities.organizationId, ctx.scope.organizationId),
                eq(entities.entityId, sql`${source.projectEntityId}`),
                eq(entities.entityType, "project"),
                isNull(entities.archivedAt),
                ctx.readable(entities.entityId),
                owner.readable(entities.entityId),
              ),
            ),
        ),
      ),
    ),
    and(
      eq(sql`${source.kind}`, "channel"),
      exists(
        ctx.db
          .select({ id: messagingConversations.id })
          .from(messagingConversations)
          .innerJoin(
            entities,
            and(
              eq(entities.organizationId, messagingConversations.organizationId),
              eq(entities.entityId, messagingConversations.channelEntityId),
            ),
          )
          .where(
            and(
              eq(messagingConversations.id, sql`${source.conversationId}`),
              inboxChannelReadable(ctx, ownerId),
            ),
          ),
      ),
    ),
  );
}

/** Validate all submitted references in one statement without loading record names. */
export async function readableInboxSourceIds(
  ctx: RepositoryContext,
  ownerId: string,
  sources: InboxSource[],
) {
  if (!sources.length) return new Set<string>();
  const rows = await ctx.db.execute<{ id: string }>(sql`
    SELECT incoming.id FROM (VALUES ${sql.join(
      sources.map(
        (source) => sql`(${source.id}::uuid, ${source.kind}::text,
          ${source.kind === "tasks" ? source.projectId : null}::uuid,
          ${source.kind === "channel" ? source.conversationId : null}::uuid)`,
      ),
      sql`, `,
    )}) AS incoming(id, kind, project_entity_id, conversation_id)
    WHERE ${inboxSourceReadable(ctx, ownerId, {
      kind: sql`incoming.kind`,
      projectEntityId: sql`incoming.project_entity_id`,
      conversationId: sql`incoming.conversation_id`,
    })}`);
  return new Set(rows.map((row) => row.id));
}

export async function readInboxConfig(
  ctx: RepositoryContext,
  ownerId: string,
): Promise<InboxConfig> {
  const [config] = await ctx.db
    .select()
    .from(inboxZeroConfigs)
    .where(inboxOwned(ctx, ownerId, inboxZeroConfigs));
  if (!config) {
    const visible = await readableInboxSourceIds(ctx, ownerId, defaultInboxConfig.sources);
    const sources = defaultInboxConfig.sources
      .filter((source) => visible.has(source.id))
      .map((source) => ({ ...source }));
    return { ...defaultInboxConfig, sources };
  }
  const rows = await ctx.db
    .select()
    .from(inboxZeroSources)
    .where(and(inboxOwned(ctx, ownerId, inboxZeroSources), inboxSourceReadable(ctx, ownerId)))
    .orderBy(asc(inboxZeroSources.position), asc(inboxZeroSources.id));
  return {
    revision: config.revision,
    defaultView: config.defaultView,
    sources: rows.map((row): InboxSource => ({
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      ...(row.kind === "tasks"
        ? { kind: "tasks", projectId: row.projectEntityId }
        : { kind: "channel", conversationId: row.conversationId! }),
    })),
  };
}
