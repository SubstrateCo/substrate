import { activityList } from "@substrate/contracts/activity";
import {
  contextEntity,
  contextFollow,
  contextLink,
  contextMessage,
  contextMessagePage,
  contextRecordLabels,
  contextRecordLink,
  contextRelated,
  contextSearch,
  contextSourceTask,
  contextTarget,
  contextTargets,
} from "@substrate/contracts/context/input";
import {
  notificationGroupEventsInput,
  notificationGroupReadInput,
  notificationGroupsInput,
} from "@substrate/contracts/context/notification-groups";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createContextRoutes(ep: Endpoints) {
  return new Hono()
    .post(
      "/message-page",
      ...ep.workspace("json", contextMessagePage, (s, input) =>
        s.repositories.context.messagePage(input.messageIds),
      ),
    )
    .get(
      "/related",
      ...ep.workspace("query", contextRelated, (s, { entityId, group, cursor, limit, fieldId }) =>
        s.repositories.context.related(entityId, { group, cursor, limit, fieldId }),
      ),
    )
    .post(
      "/record-links",
      ...ep.workspaceWrite("json", contextRecordLink, (s, input) =>
        s.repositories.context.changeRecordLink(input.entityId, input.otherEntityId, false),
      ),
    )
    .delete(
      "/record-links",
      ...ep.workspaceWrite("json", contextRecordLink, (s, input) =>
        s.repositories.context.changeRecordLink(input.entityId, input.otherEntityId, true),
      ),
    )
    .get(
      "/discussion",
      ...ep.workspace("query", contextEntity, (s, input) =>
        s.repositories.context.findDiscussion(input.entityId),
      ),
    )
    .post(
      "/discussion",
      ...ep.workspaceWrite("json", contextEntity, (s, input) =>
        s.repositories.context.openDiscussion(input.entityId),
      ),
    )
    .get(
      "/following",
      ...ep.workspace("query", contextEntity, (s, input) =>
        s.repositories.context.recordFollowing(input.entityId),
      ),
    )
    .post(
      "/follow",
      ...ep.workspaceWrite("json", contextFollow, (s, input) =>
        s.repositories.context.followRecord(input.entityId, input.following),
      ),
    )
    .get(
      "/message-target",
      ...ep.workspace("query", contextTarget, (s, input) =>
        s.repositories.context.messageTarget(input.conversationId, input.messageId),
      ),
    )
    .post(
      "/message-targets",
      ...ep.workspace("json", contextTargets, (s, input) =>
        s.repositories.context.messageTargets(input.targets),
      ),
    )
    .get(
      "/message-location",
      ...ep.workspace("query", contextMessage, (s, input) =>
        s.repositories.context.messageLocation(input.messageId),
      ),
    )
    .post(
      "/search",
      ...ep.workspaceCancellable("json", contextSearch, (s, input, signal) =>
        s.repositories.context.search(input, signal),
      ),
    )
    .post(
      "/record-labels",
      ...ep.workspace("json", contextRecordLabels, async (s, input) => ({
        items: await s.repositories.context.recordLabels(input.ids),
      })),
    )
    .post(
      "/source-tasks",
      ...ep.workspaceWrite("json", contextSourceTask, (s, input) =>
        s.repositories.context.createTaskFromMessage(input),
      ),
    )
    .post(
      "/links",
      ...ep.workspace("json", contextLink, async (s, input) => {
        await ep.publish(await s.repositories.context.attach(input.messageId, input.entityId));
        return null;
      }),
    )
    .delete(
      "/links",
      ...ep.workspace("json", contextLink, async (s, input) => {
        await ep.publish(await s.repositories.context.detach(input.messageId, input.entityId));
        return null;
      }),
    )
    .get(
      "/activity",
      ...ep.workspace("query", activityList, (s, input) =>
        s.repositories.activity.list(input.entityId, {
          limit: input.limit,
          before:
            input.beforeCreatedAt && input.beforeId
              ? { createdAt: input.beforeCreatedAt, id: input.beforeId }
              : undefined,
        }),
      ),
    )
    .get(
      "/notifications/groups",
      ...ep.workspace("query", notificationGroupsInput, (s, input) =>
        s.repositories.feed.groups(input),
      ),
    )
    .get(
      "/notifications/alerts",
      ...ep.member("query", notificationGroupsInput, (s, input) =>
        s.repositories.feed.groups({ ...input, filter: "unread" }),
      ),
    )
    .get(
      "/notifications/events",
      ...ep.workspace("query", notificationGroupEventsInput, (s, input) =>
        s.repositories.feed.groupEvents(input),
      ),
    )
    .get(
      "/notifications/unread",
      ...ep.workspace("query", workspaceInput, async (s) => ({
        unread: await s.repositories.feed.hasUnread(),
      })),
    )
    .post(
      "/notifications/read-group",
      ...ep.workspace("json", notificationGroupReadInput, async (s, input) => {
        await ep.publish(await s.repositories.feed.markGroupRead(input));
        return null;
      }),
    )
    .post(
      "/notifications/read-all",
      ...ep.workspace("json", workspaceInput, async (s) => {
        await ep.publish(await s.repositories.feed.markAllRead());
        return null;
      }),
    )
    .post(
      "/notifications/read-entity",
      ...ep.workspace("json", contextEntity, async (s, input) => {
        await ep.publish(await s.repositories.feed.markEntityRead(input.entityId));
        return null;
      }),
    );
}
