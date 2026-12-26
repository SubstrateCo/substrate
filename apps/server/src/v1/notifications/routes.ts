import {
  conversationNotificationParams,
  updateAccountNotificationPreferences,
  updateConversationNotificationPreferences,
  updateWorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createNotificationPreferencesRoutes(ep: Endpoints) {
  return new Hono()
    .get("/preferences", ...ep.user((s) => s.owner.notifications.get()))
    .patch(
      "/preferences",
      ...ep.userWrite(updateAccountNotificationPreferences, (s, input) =>
        s.owner.notifications.update(input),
      ),
    )
    .get(
      "/preferences/workspace",
      ...ep.workspace("query", workspaceInput, (s) =>
        s.repositories.notificationPreferences.workspace(),
      ),
    )
    .patch(
      "/preferences/workspace",
      ...ep.workspaceWrite("json", updateWorkspaceNotificationPreferences, (s, input) =>
        s.repositories.notificationPreferences.updateWorkspace(input),
      ),
    )
    .get(
      "/preferences/conversations/:conversationId",
      ...ep.workspaceParam(
        conversationNotificationParams,
        "query",
        workspaceInput,
        (s, { conversationId }) =>
          s.repositories.notificationPreferences.conversation(conversationId),
      ),
    )
    .patch(
      "/preferences/conversations/:conversationId",
      ...ep.workspaceParamWrite(
        conversationNotificationParams,
        "json",
        updateConversationNotificationPreferences,
        (s, { conversationId }, input) =>
          s.repositories.notificationPreferences.updateConversation(conversationId, input),
      ),
    );
}
