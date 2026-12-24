import { attentionHint } from "@substrate/contracts/realtime";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../core/repository-context";
import type { RecordedEvent } from "../agent-work/admission/record-events";
import type { MatchedActivity } from "../agent-work/subscriptions/events/activity-match";
import type { ApplicationEventBus } from "../events";
import { notifyAssignment } from "./events";

type WrittenActivity = MatchedActivity &
  RecordedEvent & {
    hasTaskWork: boolean;
    responsibleUserId: string | null;
    responsibleActorEntityId: string | null;
  };

export type ActivityEvents = {
  "activity.recorded": { context: RepositoryContext; written: WrittenActivity[] };
};

const focusActions = new Set<string>([
  "created",
  "created_from_message",
  "archived",
  "restored",
  "status_changed",
  "assignee_changed",
  "due_date_changed",
  "project_changed",
]);

export function registerActivityListeners(bus: ApplicationEventBus) {
  bus.on("activity.recorded", async ({ context, written }) => {
    for (const event of written) {
      const affectsFocus = event.entityType === "task" && focusActions.has(event.action);
      if (
        affectsFocus &&
        event.responsibleUserId &&
        event.responsibleActorEntityId !== context.scope.actorEntityId
      )
        context.effects.hint(attentionHint(event.responsibleUserId, context.scope.organizationId));
      const record: RecordType = recordTypes[event.entityType];
      if (
        record.responsible &&
        (event.action === "created" || event.action === record.responsible.changed)
      )
        await notifyAssignment(context, event.entityId, event.responsibleActorEntityId, event.id);
    }
  });
}
