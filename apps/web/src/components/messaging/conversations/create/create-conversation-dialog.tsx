import {
  createConversationFormSchema,
  type ConversationDraft,
} from "@substrate/contracts/messaging/forms";
import {
  isDirectConversation,
  type StartableConversationKind,
} from "@substrate/contracts/messaging/input";
import {
  createSidebarSectionInput,
  sidebarSectionLimits,
  type SidebarSection,
} from "@substrate/contracts/messaging/sidebar";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { RecipientField } from "../members/recipient-field";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { NativeField } from "@/components/forms/native-form";
import { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recipientAgentIds, recipientEmails } from "@/lib/people/people-picker";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useCreateConversation } from "@/queries/messaging/conversations/conversations";
import { useSidebarSectionActions } from "@/queries/messaging/sidebar";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

const copy = {
  channel: { title: "New channel", description: undefined },
  dm: {
    title: "New direct message",
    description: "Message one person. Only the two of you can read it.",
  },
  agent_dm: {
    title: "New agent DM",
    description: "A private conversation between you and one of your agents.",
  },
  group: { title: "New group message", description: "A private conversation with several people." },
};
const sectionFormSchema = createConversationFormSchema("channel").extend({
  name: createSidebarSectionInput.shape.name,
});

function recipientStatus(kind: StartableConversationKind, chosen: number) {
  if (kind === "group" && chosen < 2)
    return chosen === 1 ? "Choose one more person" : "Choose at least two people";
  if (!chosen && kind === "agent_dm") return "Choose your agent";
  if (!chosen && kind === "dm") return "Choose a person";
  return null;
}

export function CreateConversationDialog({
  kind,
  section: targetSection,
  onCreated,
  onClose,
  onRestoreFocus,
  allowSection = false,
}: {
  kind: StartableConversationKind;
  section?: SidebarSection;
  onCreated: (id: string) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  allowSection?: boolean;
}) {
  const [section, setSection] = useState(false);
  const { organizationId, userId } = useWorkspaceScope();
  const workspacePeople = useQuery({
    ...workspacePeopleQueryOptions(organizationId),
    enabled: !section,
  });
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled: !section });
  const { create: sectionCreate, move } = useSidebarSectionActions(organizationId);
  const people = workspacePeople.isSuccess
    ? workspacePeople.data.filter((person) => person.id !== userId)
    : [];
  const create = useCreateConversation(organizationId, kind);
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
      if (targetSection)
        await move.mutateAsync({ conversationId: created.current, sectionId: targetSection.id });
      return created.current;
    },
    onSuccess: onCreated,
  });
  const pending = submit.isPending || sectionCreate.isPending;
  const direct = isDirectConversation(kind);
  const unfinishedRecipient = useUnfinishedRecipient(
    "conversation-recipients",
    direct ? "Choose one person or agent for a direct message." : undefined,
  );
  const recipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { name: "", recipients, isPrivate: false },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: section ? sectionFormSchema : createConversationFormSchema(kind) },
    onSubmit: ({ value }) => {
      if (pending) return;
      if (section) sectionCreate.mutate({ name: value.name }, { onSuccess: onClose });
      else submit.mutate(value);
    },
  });
  const text = copy[kind];
  let description = text.description;
  if (targetSection) description = `Add a channel to ${targetSection.name}.`;
  if (section) description = "Only you see your sections.";
  const chosen = useSelector(form.store, (state) => state.values.recipients.length);
  const status = section ? null : recipientStatus(kind, chosen);
  let nameLabel = "Group name (optional)";
  let namePlaceholder = "For example: Launch team";
  if (kind === "channel") {
    nameLabel = "Channel name";
    namePlaceholder = "For example: product-updates";
  }
  if (section) {
    nameLabel = "Section name";
    namePlaceholder = "For example: Clients, Launch, Research";
  }
  const nameField = !direct && (
    <form.Field name="name">
      {(field) => (
        <FormTextField
          field={field}
          id="conversation-name"
          label={nameLabel}
          placeholder={namePlaceholder}
          maxLength={80}
          disabled={pending}
          required={kind === "channel"}
        />
      )}
    </form.Field>
  );
  const submitLabel = kind === "channel" ? "Create channel" : "Start conversation";
  return (
    <FormDialog
      title={section ? "New section" : text.title}
      description={description}
      saveLabel={section ? "Create section" : submitLabel}
      pending={pending}
      disabled={!!status && !unfinishedRecipient.pendingText.trim()}
      status={status}
      error={section ? sectionCreate.error : (submit.error ?? catalog.error)}
      errorDescription={
        section
          ? "We couldn’t create this section. Check the name and try again."
          : "We couldn’t create this conversation. Check the people and try again."
      }
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (!section && unfinishedRecipient.refuse()) return;
        return form.handleSubmit();
      }}
    >
      {allowSection && !targetSection && kind === "channel" && (
        <Field>
          <FieldLabel htmlFor="message-create-kind">Create</FieldLabel>
          <Select
            value={section ? "section" : "channel"}
            disabled={pending}
            onValueChange={(value) => setSection(value === "section")}
          >
            <SelectTrigger id="message-create-kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="channel">Channel</SelectItem>
              <SelectItem value="section">Section</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
      {kind === "channel" && nameField}
      {!section && (
        <form.Field name="recipients">
          {(field) => (
            <RecipientField
              field={field}
              unfinished={unfinishedRecipient}
              label={kind === "channel" ? "Members" : "To"}
              people={people}
              agentsOnly={kind === "agent_dm"}
              agents={(catalog.data?.agents ?? []).filter((agent) => agent.enabled)}
              max={direct ? 1 : undefined}
              disabled={pending}
            />
          )}
        </form.Field>
      )}
      {kind === "group" && nameField}
      {kind === "channel" && !section && (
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

export function SidebarSectionNameDialog({
  name,
  conversationName,
  onSave,
  ...state
}: {
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onRestoreFocus: () => void;
  name?: string;
  conversationName?: string;
  onSave: (name: string) => void;
}) {
  const renaming = name !== undefined;
  return (
    <FormDialog
      title={renaming ? "Rename section" : "Create a section"}
      description={
        !renaming && conversationName
          ? `${conversationName} moves into the new section. Only you see your sections.`
          : "Only you see your sections."
      }
      saveLabel={renaming ? "Save" : "Create"}
      nativeValidation
      {...state}
      onSubmit={(form) => {
        const parsed = createSidebarSectionInput.shape.name.safeParse(form.get("name"));
        onSave(parsed.success ? parsed.data : "");
      }}
    >
      <NativeField
        id="sidebar-section-name"
        name="name"
        label="Name"
        placeholder="e.g. Clients, Launch, Leadership"
        defaultValue={name}
        maxLength={sidebarSectionLimits.name}
        required
        missingMessage="Enter a name for the section."
        autoComplete="off"
        autoFocus
      />
    </FormDialog>
  );
}
