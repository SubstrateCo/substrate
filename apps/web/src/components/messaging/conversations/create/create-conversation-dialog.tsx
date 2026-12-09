import {
  createConversationFormSchema,
  type ConversationDraft,
} from "@substrate/contracts/messaging/forms";
import {
  isDirectConversation,
  type StartableConversationKind,
} from "@substrate/contracts/messaging/input";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useRef } from "react";

import { useUnfinishedRecipient } from "../members/use-unfinished-recipient";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { PeoplePicker } from "@/components/people/people-picker";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recipientAgentIds, recipientEmails } from "@/lib/people/people-picker";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useCreateConversation } from "@/queries/messaging/conversations/conversations";
import { useSidebarSectionActions } from "@/queries/messaging/sidebar";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

const copy = {
  channel: {
    title: "New channel",
    description: undefined,
    submit: "Create channel",
    placeholder: "Search people and agents",
  },
  dm: {
    title: "New direct message",
    description: "Message one person. Only the two of you can read it.",
    submit: "Start conversation",
    placeholder: "Search people and agents",
  },
  agent_dm: {
    title: "New agent DM",
    description: "A private conversation between you and one of your agents.",
    submit: "Start conversation",
    placeholder: "Search your agents",
  },
  group: {
    title: "New group message",
    description: "A private conversation with several people.",
    submit: "Start conversation",
    placeholder: "Search people and agents",
  },
};

const minimumRecipients: Record<StartableConversationKind, number> = {
  channel: 0,
  dm: 1,
  agent_dm: 1,
  group: 2,
};

function recipientStatus(kind: StartableConversationKind, chosen: number) {
  if (kind === "agent_dm") return "Choose your agent";
  if (kind === "dm") return "Choose a person";
  return chosen === 1 ? "Choose one more person" : "Choose at least two people";
}

export function CreateConversationDialog({
  kind,
  section,
  onCreated,
  onClose,
  onRestoreFocus,
}: {
  kind: StartableConversationKind;
  section?: SidebarSection;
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
  const { move } = useSidebarSectionActions(organizationId);
  const created = useRef<string | null>(null);
  const submit = useMutation({
    mutationFn: async ({ name, recipients, isPrivate }: ConversationDraft) => {
      if (!created.current) {
        const conversation = await create.mutateAsync({
          name: name.trim() || undefined,
          private: isPrivate,
          emails: recipientEmails(recipients),
          agentIds: recipientAgentIds(recipients),
        });
        created.current = conversation.id;
      }
      if (section)
        await move.mutateAsync({ conversationId: created.current, sectionId: section.id });
      return created.current;
    },
    onSuccess: onCreated,
  });
  const pending = submit.isPending;
  const limit = isDirectConversation(kind)
    ? "Choose one person or agent for a direct message."
    : undefined;
  const unfinishedRecipient = useUnfinishedRecipient("conversation-recipients", limit);
  const recipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { name: "", recipients, isPrivate: false },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: createConversationFormSchema(kind) },
    onSubmit: ({ value }) => {
      if (pending) return;
      submit.mutate(value);
    },
  });
  const text = copy[kind];
  const chosen = useSelector(form.store, (state) => state.values.recipients.length);
  const missing = Math.max(0, minimumRecipients[kind] - chosen);
  const nameField = !isDirectConversation(kind) && (
    <form.Field name="name">
      {(field) => (
        <FormTextField
          field={field}
          id="conversation-name"
          label={kind === "channel" ? "Channel name" : "Group name (optional)"}
          placeholder={
            kind === "channel" ? "For example: product-updates" : "For example: Launch team"
          }
          maxLength={80}
          disabled={pending}
          required={kind === "channel"}
        />
      )}
    </form.Field>
  );
  return (
    <FormDialog
      title={text.title}
      description={section ? `Add a channel to ${section.name}.` : text.description}
      saveLabel={text.submit}
      pending={pending}
      disabled={missing > 0 && !unfinishedRecipient.pendingText.trim()}
      status={missing > 0 ? recipientStatus(kind, chosen) : null}
      error={submit.error ?? catalog.error}
      errorDescription="We couldn’t create this conversation. Check the people and try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (unfinishedRecipient.refuse()) return;
        return form.handleSubmit();
      }}
    >
      {kind === "channel" && nameField}
      <form.Field name="recipients">
        {(field) => {
          const unfinished = unfinishedRecipient.message;
          const invalid = !field.state.meta.isValid || !!unfinished;
          return (
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor="conversation-recipients">
                {kind === "channel" ? "Members" : "To"}
              </FieldLabel>
              <PeoplePicker
                id="conversation-recipients"
                people={kind === "agent_dm" ? [] : people}
                agents={(catalog.data?.agents ?? []).filter((agent) => agent.enabled)}
                allowEmail={false}
                value={field.state.value}
                max={isDirectConversation(kind) ? 1 : undefined}
                limitText={limit}
                placeholder={text.placeholder}
                disabled={pending}
                invalid={invalid}
                describedBy={invalid ? "conversation-recipients-error" : undefined}
                onValueChange={field.handleChange}
                onPendingTextChange={unfinishedRecipient.onPendingTextChange}
                onBlur={field.handleBlur}
              />
              {unfinished ? (
                <FieldError id="conversation-recipients-error">{unfinished}</FieldError>
              ) : (
                invalid && (
                  <FieldError id="conversation-recipients-error" errors={field.state.meta.errors} />
                )
              )}
            </Field>
          );
        }}
      </form.Field>
      {kind === "group" && nameField}
      {kind === "channel" && (
        <form.Field name="isPrivate">
          {(field) => (
            <Field orientation="horizontal">
              <Checkbox
                id="conversation-private"
                checked={field.state.value}
                onCheckedChange={(checked) => field.handleChange(checked === true)}
                onBlur={field.handleBlur}
                disabled={pending}
                aria-describedby="conversation-private-description"
              />
              <FieldContent>
                <FieldLabel htmlFor="conversation-private">Make this channel private</FieldLabel>
                <FieldDescription id="conversation-private-description">
                  Only people who are added can find and read it.
                </FieldDescription>
              </FieldContent>
            </Field>
          )}
        </form.Field>
      )}
    </FormDialog>
  );
}
