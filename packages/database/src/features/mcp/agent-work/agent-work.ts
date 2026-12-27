import { eventGroupMeanings, eventGroups, type EventGroup } from "@substrate/contracts/activity";
import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { SubscriptionView } from "@substrate/contracts/agent-work";
import { requiredAppsForEntityType } from "@substrate/contracts/apps";

import { requireAppsEnabled } from "../../../core/apps/access";
import { entities } from "../../../core/entities/schema";
import { disabledEntityTypesQuery } from "../../../core/permissions/app-visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { toIsoOrNull } from "../../../core/values";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { subscriptionViews } from "../../agent-work/owner/subscriptions";
import type { ItemRow } from "../../agent-work/queue/items";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { cancelWake, pendingWakes, setWake } from "../../agent-work/queue/wakes";
import { agentWorkItems } from "../../agent-work/queue/work-items.schema";
import {
  createRoutine,
  deleteRoutine,
  listRoutines,
  requireRoutine,
  routineApproved,
  updateRoutine,
  type RoutineRow,
} from "../../agent-work/routines/routines";
import { unexpiredSubscription } from "../../agent-work/subscriptions/automatic";
import {
  createSubscription,
  deleteSubscription,
  requireSubscription,
  updateSubscription,
  type SubscribingAgent,
  type SubscriptionRow,
} from "../../agent-work/subscriptions/subscriptions";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import type { ServerTurn } from "../execution/turn";
import { newest, newestFirstPagination, olderThan, position } from "../pagination";
import { hasOwnerRequest } from "./owner-request";
import { listMyWork } from "./work-log";
import { and, desc, eq, sql } from "drizzle-orm";

const wakeResult = (item: ItemRow) => ({
  wakeId: item.id,
  at: item.availableAt.toISOString(),
  note: item.body ?? "",
});

function routineResult(row: RoutineRow): McpOutput<"create_routine"> {
  return {
    routineId: row.id,
    name: row.name,
    prompt: row.prompt,
    cron: row.cron,
    timezone: row.timezone,
    enabled: row.enabled,
    pauseReason: row.pauseReason,
    expiresAt: toIsoOrNull(row.expiresAt),
    maxRuns: row.maxRuns,
    runsStarted: row.runsStarted,
    destination: {
      conversationId: row.destinationConversationId,
      threadId: row.destinationThreadId,
    },
    approved: routineApproved(row),
    approval: {
      status: routineApproved(row) ? "approved" : "pending",
      revision: row.revision,
    },
    nextFireAt: toIsoOrNull(row.nextFireAt),
    lastFiredAt: toIsoOrNull(row.lastFiredAt),
  };
}

const unknownSubscription =
  "You have no subscription with this ID. list_subscriptions shows your subscriptions.";

function subscriptionResult(
  view: SubscriptionView,
): McpOutput<"update_subscriptions">["records"][number] {
  // A conversation subscription has no record-event kinds.
  const kinds: readonly EventGroup[] = view.scope === "conversation" ? [] : eventGroups;
  return {
    subscriptionId: view.id,
    scope: view.scope,
    record: view.scopeRecord && {
      recordId: view.scopeRecord.id,
      type: view.scopeRecord.entityType,
      title: view.scopeRecord.title,
    },
    conversation: view.scopeConversation && {
      conversationId: view.scopeConversation.id,
      kind: view.scopeConversation.kind,
      name: view.scopeConversation.title,
    },
    threadId: view.scopeThreadId,
    rootMessagesOnly: view.rootMessagesOnly ?? false,
    recordTypes: view.entityTypes,
    events: view.groups.filter((group) => kinds.includes(group)),
    notDelivered: kinds.flatMap((group) =>
      view.groups.includes(group) ? [] : [`${group}: ${eventGroupMeanings[group]}`],
    ),
    changedFields: view.changedFields,
    actions: view.actions,
    paused: view.status === "paused",
    pauseReason: view.pauseReason,
    createdBy: view.createdBy,
    stopOnCompletion: view.stopOnCompletion ?? false,
    standing: view.standing ?? false,
    taskStatus: view.taskStatus ?? null,
    expiresAt: view.expiresAt ?? null,
    instructions: view.instructions,
    destination: view.destination,
    figures: view.figures,
    lastEventAt: view.lastEventAt,
    lastFiredAt: view.lastFiredAt,
  };
}

export function requireWatchTypes(ctx: RepositoryContext, types: readonly string[] = []) {
  return requireAppsEnabled(ctx, types.flatMap(requiredAppsForEntityType));
}

async function subscribe(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  userAgentId: string,
  kind: SubscribingAgent["kind"],
  input: McpInput<"create_subscriptions">["records"][number],
): Promise<McpOutput<"create_subscriptions">["records"][number]> {
  const { events, ...watch } = input;
  await requireWatchTypes(ctx, watch.recordTypes);
  if (watch.recordId && ctx.scope.disabledApps?.length)
    await ctx.requireAccess(watch.recordId, "view");
  const { subscription, created } = await createSubscription(
    ctx.db,
    {
      organizationId: identity.organizationId,
      ownerUserId: identity.userId,
      userAgentId,
      kind,
      agentActorEntityId: ctx.scope.actorEntityId,
    },
    { ...watch, groups: events },
    "agent",
  );
  const [view] = await subscriptionViews(ctx, [subscription]);
  return { ...subscriptionResult(view!), created };
}

export function mcpAgentWorkTools(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  turn: ServerTurn,
) {
  const { db } = ctx;
  const owner = { organizationId: identity.organizationId, userId: identity.userId };
  async function session() {
    const [row] = await db.select().from(agentSessions).where(eq(agentSessions.id, turn.sessionId));
    return row!;
  }
  const ownRoutine = (routineId: string) => requireRoutine(db, owner, routineId, turn.userAgentId);
  return {
    ...subscriptionTools(ctx, identity, turn.userAgentId, turn),
    listMyWork: (input: McpInput<"list_my_work">) =>
      listMyWork(ctx, identity, turn.userAgentId, input),
    async listScheduledWork({ kind }: McpInput<"list_scheduled_work">) {
      const [routines, wakes] = await Promise.all([
        kind === "wake" ? undefined : listRoutines(db, owner, turn.userAgentId),
        kind === "routine" ? undefined : pendingWakes(db, turn.userAgentId),
      ]);
      return {
        ...(routines && { routines: routines.map(routineResult) }),
        ...(wakes && {
          wakes: wakes.map((item) => ({
            ...wakeResult(item),
            createdAt: item.createdAt.toISOString(),
          })),
        }),
      };
    },
    async createRoutine(input: McpInput<"create_routine">) {
      return routineResult(await createRoutine(db, owner, turn.userAgentId, input, "agent"));
    },
    async updateRoutine(input: McpInput<"update_routine">) {
      const routine = await ownRoutine(input.routineId);
      const authorized = await hasOwnerRequest(
        db,
        identity,
        turn,
        input.changes.enabled === true && routine.pauseReason === "owner"
          ? routine.pausedAt
          : undefined,
      );
      return routineResult(
        await updateRoutine(db, routine, input.changes, "agent", new Date(), authorized),
      );
    },
    async deleteRoutine(input: McpInput<"delete_routine">) {
      await deleteRoutine(db, await ownRoutine(input.routineId));
      return { deleted: true as const };
    },
    async wakeMe(input: McpInput<"wake_me">) {
      if ((input.at === undefined) === (input.afterMinutes === undefined))
        throw new ValidationError(
          "Set exactly one of afterMinutes and at: afterMinutes for a delay, at for a clock time.",
        );
      const now = new Date();
      const at = input.at
        ? new Date(input.at)
        : new Date(now.getTime() + input.afterMinutes! * 60_000);
      return wakeResult(await setWake(db, await session(), turn.turnId, { ...input, at }, now));
    },
    async cancelWake(input: McpInput<"cancel_wake">) {
      const cancelled = await cancelWake(
        db,
        and(eq(agentWorkItems.id, input.wakeId), eq(agentWorkItems.userAgentId, turn.userAgentId)),
      );
      if (!cancelled)
        throw new ValidationError(
          "No waiting wake has this ID. It ran or was cancelled. list_scheduled_work with kind wake shows the waiting ones.",
        );
      return { cancelled: true as const };
    },
  };
}

export async function editableSubscription(
  ctx: RepositoryContext,
  owner: SessionIdentity,
  userAgentId: string,
  subscriptionId: string,
) {
  const row = await requireSubscription(ctx.db, owner, subscriptionId, userAgentId).catch(
    (error: Error) => {
      if (error instanceof AccessDeniedError) throw new ValidationError(unknownSubscription);
      throw error;
    },
  );
  if (row.scope === "responsible")
    throw new ValidationError("Only your owner can change this protected subscription.");
  await requireWatchTypes(ctx, row.entityTypes);
  if (row.scopeEntityId) await ctx.requireAccess(row.scopeEntityId, "view");
  return row;
}

export function subscriptionTools(
  ctx: RepositoryContext,
  owner: SessionIdentity,
  userAgentId: string,
  source?: ServerTurn | "external",
) {
  const { db } = ctx;
  const external = source === "external";
  const turn = external ? undefined : source;
  const review = !external && (!turn || turn.review);
  const subscriptionResults = async (rows: SubscriptionRow[]) =>
    (await subscriptionViews(ctx, rows)).map(subscriptionResult);
  return {
    async create_subscriptions(
      input: McpInput<"create_subscriptions">,
    ): Promise<McpOutput<"create_subscriptions">> {
      return ctx.transaction(async (tx) => {
        const records: McpOutput<"create_subscriptions">["records"] = [];
        const seen = new Set<string>();
        for (const record of input.records) {
          if (review && record.destination)
            throw new ValidationError(
              "A review can only create watches that report privately to your owner. Leave destination out.",
            );
          // Continue the owner's request thread unless the owner chose another destination.
          const asked =
            turn?.sessionKind === "dm" && turn.origin?.threadId ? turn.origin : undefined;
          const result = await subscribe(
            tx,
            owner,
            userAgentId,
            external ? "external" : "harness",
            {
              ...record,
              destination: record.destination ?? asked,
            },
          );
          if (seen.has(result.subscriptionId))
            throw new ValidationError(
              "Supply each watch target only once in records, including records in the same container. Nothing was changed.",
            );
          seen.add(result.subscriptionId);
          records.push(result);
        }
        return { records };
      });
    },
    async update_subscriptions(
      input: McpInput<"update_subscriptions">,
    ): Promise<McpOutput<"update_subscriptions">> {
      if (new Set(input.updates.map((update) => update.recordId)).size !== input.updates.length)
        throw new ValidationError(
          "Supply each subscription only once in updates. Nothing was changed.",
        );
      return ctx.transaction(async (tx) => {
        const updated: SubscriptionRow[] = [];
        for (const { recordId, changes: inputChanges } of input.updates) {
          if (
            review &&
            (inputChanges.threadId !== undefined ||
              inputChanges.destination !== undefined ||
              inputChanges.paused === false)
          )
            throw new ValidationError("A review cannot retarget or resume a subscription.");
          const { events, ...rest } = inputChanges;
          const changes = { ...rest, groups: events };
          if (Object.values(changes).every((value) => value === undefined))
            throw new ValidationError(
              "Supply at least one of instructions, events, actions, changedFields, taskStatus, destination, threadId, rootMessagesOnly and paused.",
            );
          const row = await editableSubscription(tx, owner, userAgentId, recordId);
          const authorized =
            !!turn &&
            (await hasOwnerRequest(
              tx.db,
              owner,
              turn,
              inputChanges.paused === false && row.pauseReason === "owner"
                ? row.pausedAt
                : undefined,
            ));
          updated.push(
            await updateSubscription(tx.db, row, changes, "agent", new Date(), authorized),
          );
        }
        return { records: (await subscriptionViews(tx, updated)).map(subscriptionResult) };
      });
    },
    async delete_subscriptions(
      input: McpInput<"delete_subscriptions">,
    ): Promise<McpOutput<"delete_subscriptions">> {
      if (new Set(input.recordIds).size !== input.recordIds.length)
        throw new ValidationError(
          "Supply each subscription only once in recordIds. Nothing was changed.",
        );
      return ctx.transaction(async (tx) => {
        const records: McpOutput<"delete_subscriptions">["records"] = [];
        for (const subscriptionId of input.recordIds) {
          const row = await editableSubscription(tx, owner, userAgentId, subscriptionId);
          if (
            row.pauseReason === "owner" &&
            (!turn || !(await hasOwnerRequest(tx.db, owner, turn, row.pausedAt)))
          )
            throw new ValidationError("Only your owner can remove an owner-paused subscription.");
          await deleteSubscription(tx.db, row);
          records.push({ subscriptionId, deleted: true });
        }
        return { records };
      });
    },
    async list_subscriptions(input: McpInput<"list_subscriptions">) {
      const p = newestFirstPagination(ctx.scope, "list_subscriptions", input);
      const createdAt = newest(agentSubscriptions.createdAt);
      const rows = await db
        .select()
        .from(agentSubscriptions)
        .where(
          and(
            eq(agentSubscriptions.organizationId, owner.organizationId),
            eq(agentSubscriptions.userAgentId, userAgentId),
            sql`NOT EXISTS (
              SELECT 1 FROM (${disabledEntityTypesQuery(owner.organizationId, ctx.scope.disabledApps)}) disabled
              WHERE ${agentSubscriptions.entityTypes} ? disabled.entity_type::text
                OR EXISTS (SELECT 1 FROM ${entities} e
                  WHERE e.organization_id = ${agentSubscriptions.organizationId}
                    AND e.entity_id = ${agentSubscriptions.scopeEntityId}
                    AND e.entity_type = disabled.entity_type)
            )`,
            unexpiredSubscription(),
            olderThan(p, createdAt, agentSubscriptions.id),
          ),
        )
        .orderBy(desc(createdAt), desc(agentSubscriptions.id))
        .limit(p.take);
      const page = p.page(rows, (row) => position({ id: row.id, at: row.createdAt }));
      return { ...page, items: await subscriptionResults(page.items) };
    },
  };
}
