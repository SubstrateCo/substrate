import {
  inboxConfigForStorage,
  type InboxConfig,
  type InboxPage,
  type InboxQuery,
} from "@substrate/contracts/inbox-zero";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { listInbox } from "./queue";
import { inboxZeroConfigs, inboxZeroSources } from "./schema";
import {
  inboxOwned,
  inboxOwner,
  inboxSourceReadable,
  readableInboxSourceIds,
  readInboxConfig,
} from "./sources";
import { and, eq, notInArray, sql } from "drizzle-orm";

export function inboxZeroRepository(context: RepositoryContext) {
  return {
    async list(input: InboxQuery): Promise<InboxPage> {
      const ownerId = await inboxOwner(context);
      return listInbox(context, await readInboxConfig(context, ownerId), input, ownerId);
    },
    async configure(input: InboxConfig): Promise<InboxConfig> {
      const parsed = inboxConfigForStorage.safeParse(input);
      if (!parsed.success) throw new ValidationError("Invalid inbox settings.");
      input = parsed.data;
      // oxlint-disable-next-line no-unused-expressions -- The effects getter rejects read-only contexts.
      context.effects;
      return context.transaction(async (ctx) => {
        const ownerId = await inboxOwner(ctx);
        const owned = { organizationId: ctx.scope.organizationId, actorEntityId: ownerId };
        await ctx.db.insert(inboxZeroConfigs).values(owned).onConflictDoNothing();
        const [claimed] = await ctx.db
          .update(inboxZeroConfigs)
          .set({ revision: input.revision + 1, defaultView: input.defaultView })
          .where(
            and(
              inboxOwned(ctx, ownerId, inboxZeroConfigs),
              eq(inboxZeroConfigs.revision, input.revision),
            ),
          )
          .returning({ revision: inboxZeroConfigs.revision });
        if (!claimed) throw new ConflictError("Inbox settings changed. Refresh and try again.");
        // Load only source identities, not names that the caller may no longer see.
        const saved = await ctx.db
          .select({
            id: inboxZeroSources.id,
            kind: inboxZeroSources.kind,
            projectEntityId: inboxZeroSources.projectEntityId,
            conversationId: inboxZeroSources.conversationId,
            position: inboxZeroSources.position,
            readable: sql<boolean>`coalesce(${inboxSourceReadable(ctx, ownerId)}, false)`,
          })
          .from(inboxZeroSources)
          .where(inboxOwned(ctx, ownerId, inboxZeroSources));
        const unavailable = saved.filter((source) => !source.readable);
        if (unavailable.length && ctx.scope.actorEntityId !== ownerId)
          throw new AccessDeniedError();
        if (input.sources.length + unavailable.length > 50)
          throw new ValidationError(
            "Inbox settings include unavailable sources. Remove some sources first.",
          );
        const preservedIds = new Set(unavailable.map((source) => source.id));
        const preservedTargets = new Set(
          unavailable.map((source) =>
            source.kind === "tasks"
              ? `tasks:${source.projectEntityId}`
              : `channel:${source.conversationId}`,
          ),
        );
        if (
          input.sources.some(
            (source) =>
              preservedIds.has(source.id) ||
              preservedTargets.has(
                source.kind === "tasks"
                  ? `tasks:${source.projectId}`
                  : `channel:${source.conversationId}`,
              ),
          )
        )
          throw new ConflictError(
            "Inbox settings include unavailable sources. Refresh and try again.",
          );
        const visible = await readableInboxSourceIds(ctx, ownerId, input.sources);
        if (visible.size !== input.sources.length) throw new AccessDeniedError();
        await ctx.db
          .delete(inboxZeroSources)
          .where(
            and(
              inboxOwned(ctx, ownerId, inboxZeroSources),
              unavailable.length ? notInArray(inboxZeroSources.id, [...preservedIds]) : undefined,
            ),
          );
        const positions = new Set(unavailable.map((source) => source.position));
        let position = 0;
        if (input.sources.length)
          await ctx.db.insert(inboxZeroSources).values(
            input.sources.map((source) => {
              while (positions.has(position)) position++;
              return {
                ...owned,
                id: source.id,
                name: source.name,
                kind: source.kind,
                enabled: source.enabled,
                position: position++,
                projectEntityId: source.kind === "tasks" ? source.projectId : null,
                conversationId: source.kind === "channel" ? source.conversationId : null,
              };
            }),
          );
        ctx.effects.hint({
          audience: realtimeKeys.actor(ctx.scope.organizationId, ownerId),
          domain: "inbox-zero",
        });
        return {
          revision: claimed.revision,
          sources: input.sources,
          defaultView: input.defaultView,
        };
      });
    },
  };
}
