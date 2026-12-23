import type { RepositoryContext } from "../../core/repository-context";
import type { admitResponsibleChanges } from "../agent-work/admission/record-events";
import { matchActivities } from "../agent-work/subscriptions/events/activity-match";

type ResponsibleChanges = Awaited<ReturnType<typeof admitResponsibleChanges>>;

export type RecordedActivity = {
  context: RepositoryContext;
  written: Parameters<typeof matchActivities>[3];
  woken: ResponsibleChanges["items"];
  delivered: ResponsibleChanges["delivered"];
};

export async function matchActivitySubscriptions({
  context,
  written,
  woken,
  delivered,
}: RecordedActivity) {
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
}
