import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { SubscriptionView } from "@substrate/contracts/agent-work";
import { routineApprovalPath } from "@substrate/contracts/agent-work/routine-links";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../errors";
import {
  finishHelper,
  helperBySession,
  messageHelper,
  requireHelper,
  sessionHelpers,
  startHelper,
  stopHelper,
} from "../agent-work/helpers";
import type { ItemRow } from "../agent-work/items";
import { subscriptionViews } from "../agent-work/owner/subscriptions";
import {
  createRoutine,
  deleteRoutine,
  listRoutines,
  requireRoutine,
  routineApproved,
  updateRoutine,
  type RoutineRow,
} from "../agent-work/routines/routines";
import { agentSessions } from "../agent-work/sessions.schema";
import {
  createSubscription,
  deleteSubscription,
  requireSubscription,
  updateSubscription,
  type SubscriptionRow,
} from "../agent-work/subscriptions/subscriptions";
import { agentSubscriptions } from "../agent-work/subscriptions/subscriptions.schema";
import { cancelWake, pendingWakes, setWake } from "../agent-work/wakes";
import { agentWorkItems } from "../agent-work/work-items.schema";
import { newest, newestFirstPagination, olderThan, position } from "./pagination";
import type { ServerTurn } from "./turn";
import { listMyWork } from "./work-log";
import { and, desc, eq } from "drizzle-orm";

const iso = (value: Date | null) => value?.toISOString() ?? null;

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
    expiresAt: iso(row.expiresAt),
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
      url: routineApprovalPath({
        workspaceId: row.organizationId,
        agentId: row.userAgentId,
        settings: "routines",
        routineId: row.id,
        routineRevision: row.revision,
      }),
    },
    nextFireAt: iso(row.nextFireAt),
    lastFiredAt: iso(row.lastFiredAt),
  };
}

const helperSubscriptions =
  "Helpers cannot manage subscriptions. Name what is worth following in your report; the agent that started you can subscribe.";
const unknownSubscription =
  "You have no subscription with this ID. list_subscriptions shows your subscriptions.";

function subscriptionResult(view: SubscriptionView): McpOutput<"update_subscription"> {
  return {
    subscriptionId: view.id,
    scope: view.scope,
    record: view.scopeRecord && {
      recordId: view.scopeRecord.id,
      type: view.scopeRecord.entityType,
      title: view.scopeRecord.title,
    },
    recordTypes: view.entityTypes,
    events: view.groups,
    changedFields: view.changedFields,
    includeAgents: view.includeAgents,
    level: view.level,
    paused: view.status === "paused",
    pauseReason: view.pauseReason,
    createdBy: view.createdBy,
    instructions: view.instructions,
    figures: view.figures,
    lastEventAt: view.lastEventAt,
    lastFiredAt: view.lastFiredAt,
  };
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
  const agent = {
    organizationId: owner.organizationId,
    userAgentId: turn.userAgentId,
    agentActorEntityId: ctx.scope.actorEntityId,
    ownerUserId: owner.userId,
  };
  const subscriber = () => {
    if (turn.sessionKind === "helper") throw new ValidationError(helperSubscriptions);
  };
  const ownSubscription = (subscriptionId: string) =>
    requireSubscription(db, owner, subscriptionId, turn.userAgentId).catch((error: Error) => {
      if (error instanceof AccessDeniedError) throw new ValidationError(unknownSubscription);
      throw error;
    });
  const subscriptionResults = async (rows: SubscriptionRow[]) =>
    (await subscriptionViews(ctx, rows)).map(subscriptionResult);
  return {
    listMyWork: (input: McpInput<"list_my_work">) =>
      listMyWork(ctx, identity, turn.userAgentId, input),
    async listRoutines() {
      return { items: (await listRoutines(db, owner, turn.userAgentId)).map(routineResult) };
    },
    async createRoutine(input: McpInput<"create_routine">) {
      return routineResult(await createRoutine(db, owner, turn.userAgentId, input, "agent"));
    },
    async updateRoutine(input: McpInput<"update_routine">) {
      const routine = await ownRoutine(input.routineId);
      return routineResult(await updateRoutine(db, routine, input.changes, "agent"));
    },
    async deleteRoutine(input: McpInput<"delete_routine">) {
      await deleteRoutine(db, await ownRoutine(input.routineId));
      return { deleted: true as const };
    },
    async startHelper(input: McpInput<"start_helper">) {
      const helper = await startHelper(db, await session(), input);
      return { helperId: helper.id, status: helper.status };
    },
    async listHelpers() {
      const rows = await sessionHelpers(db, turn.sessionId);
      return {
        items: rows.map((helper) => ({
          helperId: helper.id,
          task: helper.task,
          status: helper.status,
          report: helper.report,
          createdAt: helper.createdAt.toISOString(),
        })),
      };
    },
    async messageHelper(input: McpInput<"message_helper">) {
      const helper = await requireHelper(db, turn.sessionId, input.helperId);
      await messageHelper(db, helper, input.text);
      return { delivered: "queued" as const };
    },
    async stopHelper(input: McpInput<"stop_helper">) {
      const helper = await stopHelper(db, await requireHelper(db, turn.sessionId, input.helperId));
      return { helperId: helper.id, status: helper.status };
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
    async listWakes() {
      return {
        items: (await pendingWakes(db, turn.userAgentId)).map((item) => ({
          ...wakeResult(item),
          createdAt: item.createdAt.toISOString(),
        })),
      };
    },
    async cancelWake(input: McpInput<"cancel_wake">) {
      const cancelled = await cancelWake(
        db,
        and(eq(agentWorkItems.id, input.wakeId), eq(agentWorkItems.userAgentId, turn.userAgentId)),
      );
      if (!cancelled)
        throw new ValidationError(
          "No waiting wake has this ID. It ran or was cancelled. list_wakes shows the waiting ones.",
        );
      return { cancelled: true as const };
    },
    async subscribe(input: McpInput<"subscribe">): Promise<McpOutput<"subscribe">> {
      subscriber();
      const { subscription, created } = await createSubscription(
        db,
        agent,
        {
          scope: input.scope,
          recordId: input.recordId,
          recordTypes: input.recordTypes,
          groups: input.events,
          changedFields: input.changedFields,
          instructions: input.instructions,
          level: input.level,
        },
        "agent",
      );
      return { ...(await subscriptionResults([subscription]))[0]!, created };
    },
    async updateSubscription(input: McpInput<"update_subscription">) {
      subscriber();
      const { requestId: _, subscriptionId, events, ...rest } = input;
      const changes = { ...rest, groups: events };
      if (Object.values(changes).every((value) => value === undefined))
        throw new ValidationError(
          "Supply at least one of instructions, events, changedFields, level and paused.",
        );
      const updated = await updateSubscription(
        db,
        await ownSubscription(subscriptionId),
        changes,
        "agent",
      );
      return (await subscriptionResults([updated]))[0]!;
    },
    async unsubscribe(input: McpInput<"unsubscribe">) {
      subscriber();
      await deleteSubscription(db, await ownSubscription(input.subscriptionId));
      return { deleted: true as const };
    },
    async listSubscriptions(input: McpInput<"list_subscriptions">) {
      subscriber();
      const p = newestFirstPagination(ctx.scope, "list_subscriptions", input);
      const createdAt = newest(agentSubscriptions.createdAt);
      const rows = await db
        .select()
        .from(agentSubscriptions)
        .where(
          and(
            eq(agentSubscriptions.organizationId, owner.organizationId),
            eq(agentSubscriptions.userAgentId, turn.userAgentId),
            olderThan(p, createdAt, agentSubscriptions.id),
          ),
        )
        .orderBy(desc(createdAt), desc(agentSubscriptions.id))
        .limit(p.take);
      const page = p.page(rows, (row) => position({ id: row.id, at: row.createdAt }));
      return { ...page, items: await subscriptionResults(page.items) };
    },
    async finishHelper(input: McpInput<"finish_helper">) {
      const helper =
        turn.sessionKind === "helper" ? await helperBySession(db, turn.sessionId) : undefined;
      if (!helper) throw new ValidationError("Only helpers can finish.");
      await finishHelper(db, helper, input.report, new Date());
      return { saved: true as const };
    },
  };
}
