import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { SidebarOrganizer } from "../conversations/sidebar/conversation-sidebar";
import { focusConversationSidebar } from "../conversations/sidebar/conversation-sidebar-focus";
import { SidebarSectionNameDialog } from "../conversations/sidebar/sidebar-section-dialogs";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { useLatestCallback } from "@/hooks/lifecycle/use-latest-callback";
import type { Conversation } from "@/lib/messaging/conversations";
import { sidebarSectionsOptions, useSidebarSectionActions } from "@/queries/messaging/sidebar";
import { toast } from "sonner";

type SectionDialog =
  | { kind: "create"; conversation?: Conversation }
  | { kind: "rename"; section: SidebarSection }
  | { kind: "delete"; section: SidebarSection };

/** The person's own sidebar sections: their data, their changes and their dialogs. */
export function useSidebarOrganizer(
  organizationId: string,
  onRemoved: SidebarOrganizer["onRemoved"],
) {
  const sections = useQuery(sidebarSectionsOptions(organizationId));
  const actions = useSidebarSectionActions(organizationId);
  const dialog = useStateDialog<SectionDialog>(focusConversationSidebar);
  // The caller's handler changes with its selection. Keeping one stable callback preserves
  // organizer identity so sidebar rows skip re-rendering.
  const removed = useLatestCallback(onRemoved);
  const failed = (fallback: string) => (error: Error) =>
    toast.error(actionErrorMessage(error, fallback));
  const move = actions.move.mutate;
  const place = actions.place.mutate;
  const reorder = actions.reorder.mutate;
  const hideConversation = actions.hide.mutateAsync;
  const openDialog = dialog.open;
  const organizer: SidebarOrganizer = {
    sections: sections.data ?? [],
    onMove: (conversationId, sectionId) =>
      move(
        { conversationId, sectionId },
        { onError: failed("We couldn’t move this conversation. Try again.") },
      ),
    onPlace: (conversationId, sectionId, afterConversationId) =>
      place(
        { conversationId, sectionId, afterConversationId },
        { onError: failed("We couldn’t move this conversation. Try again.") },
      ),
    onCreate: (conversation) =>
      openDialog({ kind: "create", conversation }, document.activeElement),
    onRename: (section) => openDialog({ kind: "rename", section }, document.activeElement),
    onDelete: (section) => openDialog({ kind: "delete", section }, document.activeElement),
    onReorder: (sectionIds) =>
      reorder(sectionIds, {
        onError: failed("We couldn’t reorder your sections. Try again."),
      }),
    onHide: (conversation) => {
      const hide = (hidden: boolean) =>
        hideConversation({ conversationId: conversation.id, hidden });
      hide(true)
        .then(() => {
          toast.success(`${conversationName(conversation)} hidden`, {
            description: "It comes back when someone sends a message.",
            action: {
              label: "Undo",
              onClick: () =>
                void hide(false).catch(failed("We couldn’t show this conversation again.")),
            },
          });
          return removed(conversation.id);
        })
        .catch(failed("We couldn’t hide this conversation. Try again."));
    },
    onRemoved: removed,
  };
  const open = dialog.value;
  const state = {
    onClose: () => {
      dialog.close();
      actions.create.reset();
      actions.rename.reset();
      actions.remove.reset();
    },
    onRestoreFocus: dialog.restoreFocus,
  };
  let dialogs: ReactNode = null;
  if (open?.kind === "create")
    dialogs = (
      <SidebarSectionNameDialog
        {...state}
        conversationName={open.conversation && conversationName(open.conversation)}
        pending={actions.create.isPending}
        error={actions.create.error}
        onSave={(name) =>
          actions.create.mutate(
            { name, conversationId: open.conversation?.id },
            { onSuccess: state.onClose },
          )
        }
      />
    );
  else if (open?.kind === "rename")
    dialogs = (
      <SidebarSectionNameDialog
        {...state}
        name={open.section.name}
        pending={actions.rename.isPending}
        error={actions.rename.error}
        onSave={(name) =>
          actions.rename.mutate({ sectionId: open.section.id, name }, { onSuccess: state.onClose })
        }
      />
    );
  else if (open?.kind === "delete")
    dialogs = (
      <ConfirmDialog
        {...state}
        title={`Delete “${open.section.name}”?`}
        description="Its conversations move back to Channels, Partner channels and Direct messages. You stay in every conversation."
        confirmLabel="Delete section"
        destructive
        pending={actions.remove.isPending}
        error={actions.remove.error}
        onConfirm={() => actions.remove.mutate(open.section.id, { onSuccess: state.onClose })}
      />
    );
  return { organizer, dialogs };
}
