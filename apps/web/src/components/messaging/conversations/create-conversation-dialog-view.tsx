import type { ConversationDraft } from "@substrate/contracts/messaging/drafts";
import {
  isDirectConversation,
  type StartableConversationKind,
} from "@substrate/contracts/messaging/input";
import type {
  PickedRecipient,
  PickerAgent,
  PickerPerson,
} from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { useState } from "react";

import { createConversationDraftSchema } from "./create-conversation-validation";
import { ShareHistoryField } from "./share-history-field";
import { useUnfinishedRecipient } from "./use-unfinished-recipient";
import { FormDialog } from "@/components/feedback/form-dialog";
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
import { invitedRecipients } from "@/lib/people/people-picker";

const copy = {
  channel: {
    title: "New channel",
    description: "A place for your team to talk about one topic.",
    submit: "Create channel",
    placeholder: "Search workspace members and your agents",
  },
  dm: {
    title: "New direct message",
    description: "Message one person. Only the two of you can read it.",
    submit: "Start conversation",
    placeholder: "Search by name or email",
  },
  agent_dm: {
    title: "New agent DM",
    description: "A private conversation between you and one of your agents.",
    submit: "Start conversation",
    placeholder: "Search people, or type an email to invite",
  },
  group: {
    title: "New group message",
    description: "A private conversation with several people.",
    submit: "Start conversation",
    placeholder: "Search people, or type an email to invite",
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
  people,
  agents,
  onSubmit,
  onClose,
  onRestoreFocus,
  pending = false,
  error,
  meeting = false,
}: {
  kind: StartableConversationKind;
  people: readonly PickerPerson[];
  agents?: readonly PickerAgent[];
  onSubmit: (draft: ConversationDraft & { meetingEnabled?: boolean }) => void;
  onClose: () => void;
  onRestoreFocus?: () => void;
  pending?: boolean;
  error?: Error | null;
  meeting?: boolean;
}) {
  const [shareHistory, setShareHistory] = useState(false);
  const [meetingEnabled, setMeetingEnabled] = useState(meeting);
  const limit = isDirectConversation(kind)
    ? "Choose one person or agent for a direct message."
    : undefined;
  const unfinishedRecipient = useUnfinishedRecipient("conversation-recipients", limit);
  const recipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { name: "", recipients, isPrivate: meeting },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: createConversationDraftSchema(kind) },
    onSubmit: ({ value }) => {
      if (pending) return;
      const invited = invitedRecipients(value.recipients).length > 0;
      const draft: ConversationDraft & { meetingEnabled?: boolean } = {
        ...value,
        shareHistory: invited && shareHistory,
      };
      if (value.isPrivate && meetingEnabled) draft.meetingEnabled = true;
      onSubmit(draft);
    },
  });
  const text = meeting
    ? {
        title: "New meeting",
        description:
          "Create a private channel for your meeting. Chat stays here before, during, and after the call. Add people from connected organizations through channel sharing.",
        submit: "Create meeting",
        placeholder: "Search workspace members",
      }
    : copy[kind];
  const chosen = useSelector(form.store, (state) => state.values.recipients.length);
  const isPrivate = useSelector(form.store, (state) => state.values.isPrivate);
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
      description={text.description}
      saveLabel={text.submit}
      pending={pending}
      disabled={missing > 0 && !unfinishedRecipient.pendingText.trim()}
      status={missing > 0 ? recipientStatus(kind, chosen) : null}
      error={error}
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
          const invited = invitedRecipients(field.state.value).length;
          return (
            <>
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor="conversation-recipients">
                  {kind === "channel" ? "Members" : "To"}
                </FieldLabel>
                <PeoplePicker
                  id="conversation-recipients"
                  people={kind === "agent_dm" ? [] : people}
                  agents={agents}
                  allowEmail={kind !== "channel"}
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
                    <FieldError
                      id="conversation-recipients-error"
                      errors={field.state.meta.errors}
                    />
                  )
                )}
              </Field>
              {invited > 0 && (
                <ShareHistoryField
                  id="create-sharing-history"
                  invited={invited}
                  channel={kind === "channel"}
                  checked={shareHistory}
                  onCheckedChange={setShareHistory}
                  disabled={pending}
                />
              )}
            </>
          );
        }}
      </form.Field>
      {kind === "group" && nameField}
      {kind === "channel" && !meeting && (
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
      {kind === "channel" && isPrivate && !meeting && (
        <Field orientation="horizontal">
          <Checkbox
            id="conversation-meetings"
            checked={meetingEnabled}
            disabled={pending}
            onCheckedChange={(checked) => setMeetingEnabled(checked === true)}
            aria-describedby="conversation-meetings-description"
          />
          <FieldContent>
            <FieldLabel htmlFor="conversation-meetings">Enable meetings</FieldLabel>
            <FieldDescription id="conversation-meetings-description">
              Use this private channel for calls and persistent meeting chat. Share access with
              connected organizations through the channel’s existing sharing controls.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
    </FormDialog>
  );
}
