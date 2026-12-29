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
  const { items, delivered } = await admitResponsibleChanges(context, written);
  const wakes = new Set<string>();
  for (const { userAgentId, sourceRef } of items) {
    if (sourceRef.source !== "record_event") continue;
    wakes.add(`${userAgentId}:${sourceRef.activityId}`);
    wakes.add(`${userAgentId}:record:${sourceRef.entityId}`);
  }
  for (const { assistantId, sourceRef } of delivered) {
    wakes.add(`${assistantId}:${sourceRef.activityIds?.[0]}`);
  }
  const subscribed = await matchActivities(
    context.db,
    context.scope.organizationId,
    context.scope.actorEntityId,
    written,
    wakes,
    undefined,
    context.scope.turnId,
  );
  context.effects.replay(subscribed);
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
  context.effects.replay(hints);
}
