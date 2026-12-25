import type {
  createSidebarSectionInput,
  deleteSidebarSectionInput,
  hideConversationInput,
  moveToSidebarSectionInput,
  placeInSidebarInput,
  renameSidebarSectionInput,
  reorderSidebarSectionsInput,
} from "@substrate/contracts/messaging/sidebar";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import type { z } from "zod";

/** A person's own sidebar sections in Messages. */
export function createSidebarService(publish: CommittedPublisher) {
  const mutate = committedMutation(publish);
  return {
    list(scope: WorkspaceScope) {
      return serviceResult(() => scope.repositories.messaging.listSidebarSections());
    },
    create(scope: WorkspaceScope, input: z.output<typeof createSidebarSectionInput>) {
      return mutate(() =>
        scope.repositories.messaging.createSidebarSection({
          name: input.name,
          conversationId: input.conversationId,
        }),
      );
    },
    rename(scope: WorkspaceScope, input: z.output<typeof renameSidebarSectionInput>) {
      return mutate(() =>
        scope.repositories.messaging.renameSidebarSection(input.sectionId, input.name),
      );
    },
    delete(scope: WorkspaceScope, input: z.output<typeof deleteSidebarSectionInput>) {
      return mutate(() => scope.repositories.messaging.deleteSidebarSection(input.sectionId));
    },
    reorder(scope: WorkspaceScope, input: z.output<typeof reorderSidebarSectionsInput>) {
      return mutate(() => scope.repositories.messaging.reorderSidebarSections(input.sectionIds));
    },
    move(scope: WorkspaceScope, input: z.output<typeof moveToSidebarSectionInput>) {
      return mutate(() =>
        scope.repositories.messaging.moveToSidebarSection(input.conversationId, input.sectionId),
      );
    },
    place(scope: WorkspaceScope, input: z.output<typeof placeInSidebarInput>) {
      return mutate(() =>
        scope.repositories.messaging.placeInSidebar(
          input.conversationId,
          input.sectionId,
          input.afterConversationId,
        ),
      );
    },
    hide(scope: WorkspaceScope, input: z.output<typeof hideConversationInput>) {
      return mutate(() =>
        scope.repositories.messaging.hideConversation(input.conversationId, input.hidden),
      );
    },
  };
}
