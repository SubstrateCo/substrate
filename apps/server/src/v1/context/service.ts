import type { activityList } from "@substrate/contracts/activity";
import type {
  contextWorkspace,
  contextResponsible,
  contextEntity,
  contextFollow,
  contextRelated,
  contextMessage,
  contextMessagePage,
  contextTarget,
  contextTargets,
  contextLink,
  contextSearch,
  contextRecordLabels,
  contextSourceTask,
  contextNotification,
  contextNotificationPage,
} from "@substrate/contracts/context/input";
import type {
  notificationGroupsInput,
  notificationGroupEventsInput,
  notificationGroupReadInput,
} from "@substrate/contracts/context/notification-groups";
import type { RecordLinkInput } from "@substrate/contracts/context/record-links";

import type { createCommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

export function createContextService({
  publish,
}: {
  publish: ReturnType<typeof createCommittedPublisher>;
}) {
  return {
    changeRecordLink(this: void, scope: WorkspaceScope, input: RecordLinkInput, remove: boolean) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.context.changeRecordLink(
            input.entityId,
            input.otherEntityId,
            remove,
          ),
        ),
      );
    },
    getResponsible(this: void, scope: WorkspaceScope, input: z.output<typeof contextResponsible>) {
      return serviceResult(() => scope.repositories.context.responsible(input));
    },
    getMessageLinks(this: void, scope: WorkspaceScope, input: z.output<typeof contextMessage>) {
      return serviceResult(() => scope.repositories.context.messageLinks(input.messageId));
    },
    getMessagePage(this: void, scope: WorkspaceScope, input: z.output<typeof contextMessagePage>) {
      return serviceResult(() => scope.repositories.context.messagePage(input.messageIds));
    },
    getMessagePeople(this: void, scope: WorkspaceScope, input: z.output<typeof contextMessage>) {
      return serviceResult(() => scope.repositories.context.messagePeople(input.messageId));
    },
    getRelatedContext(this: void, scope: WorkspaceScope, input: z.output<typeof contextRelated>) {
      const { entityId, group, cursor, limit } = input;
      return serviceResult(() =>
        scope.repositories.context.related(entityId, { group, cursor, limit }),
      );
    },
    getDiscussion(this: void, scope: WorkspaceScope, input: z.output<typeof contextEntity>) {
      return serviceResult(() => scope.repositories.context.findDiscussion(input.entityId));
    },
    openDiscussion(this: void, scope: WorkspaceScope, input: z.output<typeof contextEntity>) {
      return serviceResult(async () => ({
        conversationId: await publish(await scope.repositories.context.discussion(input.entityId)),
      }));
    },
    getRecordFollowing(this: void, scope: WorkspaceScope, input: z.output<typeof contextEntity>) {
      return serviceResult(() => scope.repositories.context.recordFollowing(input.entityId));
    },
    followRecord(this: void, scope: WorkspaceScope, input: z.output<typeof contextFollow>) {
      return serviceResult(async () =>
        publish(await scope.repositories.context.followRecord(input.entityId, input.following)),
      );
    },
    getMessageTarget(this: void, scope: WorkspaceScope, input: z.output<typeof contextTarget>) {
      return serviceResult(() =>
        scope.repositories.context.messageTarget(input.conversationId, input.messageId),
      );
    },
    getMessageTargets(this: void, scope: WorkspaceScope, input: z.output<typeof contextTargets>) {
      return serviceResult(() => scope.repositories.context.messageTargets(input.targets));
    },
    getMessageLocation(this: void, scope: WorkspaceScope, input: z.output<typeof contextMessage>) {
      return serviceResult(() => scope.repositories.context.messageLocation(input.messageId));
    },
    searchContext(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof contextSearch>,
      signal?: AbortSignal,
    ) {
      return serviceResult(() => scope.repositories.context.search(input, signal), signal);
    },
    getRecordLabels(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof contextRecordLabels>,
    ) {
      return serviceResult(async () => ({
        items: await scope.repositories.context.recordLabels(input.ids),
      }));
    },
    createTaskFromMessage(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof contextSourceTask>,
    ) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.transaction((repos) =>
            repos.context.createTaskFromMessage(input),
          ),
        ),
      );
    },
    attachWork(this: void, scope: WorkspaceScope, input: z.output<typeof contextLink>) {
      return serviceResult(async () => {
        await publish(
          await scope.repositories.transaction((repos) =>
            repos.context.attach(input.messageId, input.entityId),
          ),
        );
        return null;
      });
    },
    detachWork(this: void, scope: WorkspaceScope, input: z.output<typeof contextLink>) {
      return serviceResult(async () => {
        await publish(
          await scope.repositories.transaction((repos) =>
            repos.context.detach(input.messageId, input.entityId),
          ),
        );
        return null;
      });
    },
    getActivity(this: void, scope: WorkspaceScope, input: z.output<typeof activityList>) {
      return serviceResult(() =>
        scope.repositories.activity.list(input.entityId, {
          limit: input.limit,
          before:
            input.beforeCreatedAt && input.beforeId
              ? { createdAt: input.beforeCreatedAt, id: input.beforeId }
              : undefined,
        }),
      );
    },
    getNotifications(this: void, scope: WorkspaceScope, _input: z.output<typeof contextWorkspace>) {
      return serviceResult(() => scope.repositories.feed.list());
    },
    getNotificationGroups(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof notificationGroupsInput>,
    ) {
      return serviceResult(() => scope.repositories.feed.groups(input));
    },
    getNotificationGroupEvents(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof notificationGroupEventsInput>,
    ) {
      return serviceResult(() => scope.repositories.feed.groupEvents(input));
    },
    getNotificationUnread(
      this: void,
      scope: WorkspaceScope,
      _input: z.output<typeof contextWorkspace>,
    ) {
      return serviceResult(async () => ({ unread: await scope.repositories.feed.hasUnread() }));
    },
    markNotificationGroupRead(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof notificationGroupReadInput>,
    ) {
      return serviceResult(async () => {
        await publish(await scope.repositories.feed.markGroupRead(input));
        return null;
      });
    },
    getNotificationPage(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof contextNotificationPage>,
    ) {
      return serviceResult(async () => {
        const rows = await scope.repositories.feed.list(input.after, {
          limit: input.limit + 1,
          unread: input.filter === "unread",
        });
        const items = rows.slice(0, input.limit);
        return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
      });
    },
    markRead(this: void, scope: WorkspaceScope, input: z.output<typeof contextNotification>) {
      return serviceResult(async () => {
        await publish(await scope.repositories.feed.markRead(input.id));
        return null;
      });
    },
    markEntityRead(this: void, scope: WorkspaceScope, input: z.output<typeof contextEntity>) {
      return serviceResult(async () => {
        await publish(await scope.repositories.feed.markEntityRead(input.entityId));
        return null;
      });
    },
    markAllRead(this: void, scope: WorkspaceScope, _input: z.output<typeof contextWorkspace>) {
      return serviceResult(async () => {
        await publish(await scope.repositories.feed.markAllRead());
        return null;
      });
    },
  };
}
export type ContextService = ReturnType<typeof createContextService>;
