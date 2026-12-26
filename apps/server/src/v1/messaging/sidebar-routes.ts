import {
  createSidebarSectionInput,
  deleteSidebarSectionInput,
  hideConversationInput,
  moveToSidebarSectionInput,
  placeInSidebarInput,
  renameSidebarSectionInput,
  reorderSidebarSectionsInput,
} from "@substrate/contracts/messaging/sidebar";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createSidebarRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/sections",
      ...ep.workspace("query", workspaceInput, (s) =>
        s.repositories.messaging.listSidebarSections(),
      ),
    )
    .post(
      "/sections",
      ...ep.workspaceWrite("json", createSidebarSectionInput, (s, input) =>
        s.repositories.messaging.createSidebarSection({
          name: input.name,
          conversationId: input.conversationId,
        }),
      ),
    )
    .post(
      "/sections/rename",
      ...ep.workspaceWrite("json", renameSidebarSectionInput, (s, input) =>
        s.repositories.messaging.renameSidebarSection(input.sectionId, input.name),
      ),
    )
    .post(
      "/sections/delete",
      ...ep.workspaceWrite("json", deleteSidebarSectionInput, (s, input) =>
        s.repositories.messaging.deleteSidebarSection(input.sectionId),
      ),
    )
    .post(
      "/sections/reorder",
      ...ep.workspaceWrite("json", reorderSidebarSectionsInput, (s, input) =>
        s.repositories.messaging.reorderSidebarSections(input.sectionIds),
      ),
    )
    .post(
      "/move",
      ...ep.workspaceWrite("json", moveToSidebarSectionInput, (s, input) =>
        s.repositories.messaging.moveToSidebarSection(input.conversationId, input.sectionId),
      ),
    )
    .post(
      "/place",
      ...ep.workspaceWrite("json", placeInSidebarInput, (s, input) =>
        s.repositories.messaging.placeInSidebar(
          input.conversationId,
          input.sectionId,
          input.afterConversationId,
        ),
      ),
    )
    .post(
      "/hide",
      ...ep.workspaceWrite("json", hideConversationInput, (s, input) =>
        s.repositories.messaging.hideConversation(input.conversationId, input.hidden),
      ),
    );
}
