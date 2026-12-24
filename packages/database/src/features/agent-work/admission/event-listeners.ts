import type { ApplicationEventBus, ApplicationEvents } from "../../events";
import { matchActivities } from "../subscriptions/events/activity-match";
import { routeMessage } from "./messages/router";
import { admitResponsibleChanges } from "./record-events";
import { taskWorkChanged } from "./task-scope";

export function registerAdmissionListeners(bus: ApplicationEventBus) {
  bus.on("activity.recorded", matchActivitySubscriptions);
  bus.on("message.created", routeCreatedMessage);
}

async function matchActivitySubscriptions({
  context,
  written,
}: ApplicationEvents["activity.recorded"]) {
  // Direct assignments take precedence over subscriptions covering the same event.
  const { items: woken, delivered } = await admitResponsibleChanges(context, written);
  const subscribed = await matchActivities(
    context.db,
    context.scope.organizationId,
    context.scope.actorEntityId,
    written,
    new Set([
      ...woken.flatMap((item) => {
        const ref = item.sourceRef;
        return ref.source === "record_event"
          ? [
              `${item.userAgentId}:${ref.activityId}`,
              `${item.userAgentId}:record:${written.find((event) => event.id === ref.activityId)?.entityId}`,
            ]
          : [];
      }),
      ...delivered.map(
        (delivery) => `${delivery.assistantId}:${delivery.sourceRef.activityIds?.[0]}`,
      ),
    ]),
    undefined,
    context.scope.turnId,
  );
  for (const hint of subscribed) context.effects.hint(hint);
  await taskWorkChanged(context, written);
}

async function routeCreatedMessage({
  context,
  scope,
  conversation,
  after,
  archived,
  subscribed,
  checkAddress,
}: ApplicationEvents["message.created"]) {
  if (archived) return;
  const hints = await routeMessage(
    context.db,
    scope,
    after,
    conversation.kind,
    subscribed,
    conversation.hasThreadDiscussions ? conversation.organizationId : undefined,
    checkAddress,
  );
  for (const hint of hints) context.effects.hint(hint);
}
