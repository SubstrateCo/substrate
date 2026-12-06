import { activityList } from "@substrate/contracts/activity";
import {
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
import {
  notificationGroupsInput,
  notificationGroupEventsInput,
  notificationGroupReadInput,
} from "@substrate/contracts/context/notification-groups";
import { contextRecordLink } from "@substrate/contracts/context/record-links";

import { respond, respondCancellable, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ContextService } from "./service";
import { Hono } from "hono";

export function createContextRoutes(services: ContextService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/responsible", v("query", contextResponsible), scopes.workspace("query"), async (c) =>
      respond(c, await services.getResponsible(c.var.scope, c.req.valid("query"))),
    )
    .post("/message-page", v("json", contextMessagePage), scopes.workspace("json"), async (c) =>
      respond(c, await services.getMessagePage(c.var.scope, c.req.valid("json"))),
    )
    .get("/message-links", v("query", contextMessage), scopes.workspace("query"), async (c) =>
      respond(c, await services.getMessageLinks(c.var.scope, c.req.valid("query"))),
    )
    .get("/message-people", v("query", contextMessage), scopes.workspace("query"), async (c) =>
      respond(c, await services.getMessagePeople(c.var.scope, c.req.valid("query"))),
    )
    .get("/related", v("query", contextRelated), scopes.workspace("query"), async (c) =>
      respond(c, await services.getRelatedContext(c.var.scope, c.req.valid("query"))),
    )
    .post("/record-links", v("json", contextRecordLink), scopes.workspace("json"), async (c) =>
      respond(c, await services.changeRecordLink(c.var.scope, c.req.valid("json"), false)),
    )
    .delete("/record-links", v("json", contextRecordLink), scopes.workspace("json"), async (c) =>
      respond(c, await services.changeRecordLink(c.var.scope, c.req.valid("json"), true)),
    )
    .get("/discussion", v("query", contextEntity), scopes.workspace("query"), async (c) =>
      respond(c, await services.getDiscussion(c.var.scope, c.req.valid("query"))),
    )
    .post("/discussion", v("json", contextEntity), scopes.workspace("json"), async (c) =>
      respond(c, await services.openDiscussion(c.var.scope, c.req.valid("json"))),
    )
    .get("/following", v("query", contextEntity), scopes.workspace("query"), async (c) =>
      respond(c, await services.getRecordFollowing(c.var.scope, c.req.valid("query"))),
    )
    .post("/follow", v("json", contextFollow), scopes.workspace("json"), async (c) =>
      respond(c, await services.followRecord(c.var.scope, c.req.valid("json"))),
    )
    .get("/message-target", v("query", contextTarget), scopes.workspace("query"), async (c) =>
      respond(c, await services.getMessageTarget(c.var.scope, c.req.valid("query"))),
    )
    .post("/message-targets", v("json", contextTargets), scopes.workspace("json"), async (c) =>
      respond(c, await services.getMessageTargets(c.var.scope, c.req.valid("json"))),
    )
    .get("/message-location", v("query", contextMessage), scopes.workspace("query"), async (c) =>
      respond(c, await services.getMessageLocation(c.var.scope, c.req.valid("query"))),
    )
    .post("/search", v("json", contextSearch), scopes.workspace("json"), async (c) =>
      respondCancellable(c, (signal) =>
        services.searchContext(c.var.scope, c.req.valid("json"), signal),
      ),
    )
    .post("/record-labels", v("json", contextRecordLabels), scopes.workspace("json"), async (c) =>
      respond(c, await services.getRecordLabels(c.var.scope, c.req.valid("json"))),
    )
    .post("/source-tasks", v("json", contextSourceTask), scopes.workspace("json"), async (c) =>
      respond(c, await services.createTaskFromMessage(c.var.scope, c.req.valid("json"))),
    )
    .post("/links", v("json", contextLink), scopes.workspace("json"), async (c) =>
      respond(c, await services.attachWork(c.var.scope, c.req.valid("json"))),
    )
    .delete("/links", v("json", contextLink), scopes.workspace("json"), async (c) =>
      respond(c, await services.detachWork(c.var.scope, c.req.valid("json"))),
    )
    .get("/activity", v("query", activityList), scopes.workspace("query"), async (c) =>
      respond(c, await services.getActivity(c.var.scope, c.req.valid("query"))),
    )
    .get("/notifications", v("query", contextWorkspace), scopes.workspace("query"), async (c) =>
      respond(c, await services.getNotifications(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/notifications/groups",
      v("query", notificationGroupsInput),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await services.getNotificationGroups(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/notifications/events",
      v("query", notificationGroupEventsInput),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await services.getNotificationGroupEvents(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/notifications/unread",
      v("query", contextWorkspace),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await services.getNotificationUnread(c.var.scope, c.req.valid("query"))),
    )
    .post(
      "/notifications/read-group",
      v("json", notificationGroupReadInput),
      scopes.workspace("json"),
      async (c) =>
        respond(c, await services.markNotificationGroupRead(c.var.scope, c.req.valid("json"))),
    )
    .get(
      "/notifications/page",
      v("query", contextNotificationPage),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await services.getNotificationPage(c.var.scope, c.req.valid("query"))),
    )
    .post(
      "/notifications/read-all",
      v("json", contextWorkspace),
      scopes.workspace("json"),
      async (c) => respond(c, await services.markAllRead(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/notifications/read",
      v("json", contextNotification),
      scopes.workspace("json"),
      async (c) => respond(c, await services.markRead(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/notifications/read-entity",
      v("json", contextEntity),
      scopes.workspace("json"),
      async (c) => respond(c, await services.markEntityRead(c.var.scope, c.req.valid("json"))),
    );
}
