import type { ConversationDraft } from "@substrate/contracts/messaging/drafts";
import type { StartableConversationKind } from "@substrate/contracts/messaging/input";

import { useMutation, useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { CreateConversationDialog as CreateConversationDialogView } from "@/components/messaging/conversations/create/create-conversation-dialog-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recipientAgentIds, recipientEmails } from "@/lib/people/people-picker";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useCreateConversation } from "@/queries/messaging/conversations/conversations";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

export function CreateConversationDialog({
  kind,
  onCreated,
  onClose,
  onRestoreFocus,
}: {
  kind: StartableConversationKind;
  onCreated: (id: string) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const workspacePeople = useQuery(workspacePeopleQueryOptions(organizationId));
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const people = workspacePeople.isSuccess
    ? workspacePeople.data.filter((person) => person.id !== userId)
    : [];
  const create = useCreateConversation(organizationId, kind);
  const created = useRef<string | null>(null);
  const submit = useMutation({
    mutationFn: async ({ name, recipients, isPrivate, shareHistory }: ConversationDraft) => {
      if (!created.current) {
        const conversation = await create.mutateAsync({
          name: name.trim() || undefined,
          private: isPrivate,
          emails: recipientEmails(recipients),
          agentIds: recipientAgentIds(recipients),
          shareHistory,
        });
        created.current = conversation.id;
      }
      return created.current;
    },
    onSuccess: onCreated,
  });
  return (
    <CreateConversationDialogView
      kind={kind}
      people={people}
      agents={(catalog.data?.agents ?? []).filter((agent) => agent.enabled)}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      pending={submit.isPending}
      error={submit.error ?? catalog.error}
      onSubmit={(draft) => submit.mutate(draft)}
    />
  );
}
