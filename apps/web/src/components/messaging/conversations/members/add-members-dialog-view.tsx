import { addMembersFormSchema } from "@substrate/contracts/messaging/forms";
import type {
  PickedRecipient,
  PickerAgent,
  PickerPerson,
} from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";

import { ShareHistoryField } from "./share-history-field";
import { useUnfinishedRecipient } from "./use-unfinished-recipient";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { PeoplePicker } from "@/components/people/people-picker";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { AddMembersError } from "@/lib/messaging/add-members";
import { invitedRecipients, recipientKey } from "@/lib/people/people-picker";

const addCopy: Record<
  "invite" | "agents" | "members",
  { description: string; placeholder: string; unfinished?: string }
> = {
  invite: {
    description:
      "Workspace members and your agents join right away. Anyone else gets an invitation.",
    placeholder: "Search people, agents, or type an email",
  },
  agents: {
    description: "Add your agents here. They read with your access and run on your desktop.",
    placeholder: "Search your agents",
    unfinished: "Choose an agent from the list, or clear your search.",
  },
  members: {
    description:
      "Add workspace members and your agents. Share with partner organizations through External collaboration.",
    placeholder: "Search workspace members and your agents",
  },
};

export function AddMembersDialog({
  name,
  channel,
  people,
  agents,
  allowEmail = true,
  onSubmit,
  pending = false,
  error,
  onClose,
  onRestoreFocus,
}: {
  name?: string;
  channel: boolean;
  people: readonly PickerPerson[];
  agents?: readonly PickerAgent[];
  allowEmail?: boolean;
  onSubmit: (
    recipients: PickedRecipient[],
    shareHistory: boolean,
    onPartial: (completed: PickedRecipient[]) => void,
  ) => void;
  pending?: boolean;
  error?: Error | null;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const unfinishedRecipient = useUnfinishedRecipient("add-member-people");
  const noRecipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { recipients: noRecipients, shareHistory: false },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: addMembersFormSchema },
    onSubmit: ({ value }) => {
      const invited = invitedRecipients(value.recipients).length > 0;
      onSubmit(value.recipients, invited && value.shareHistory, (added) => {
        const completed = new Set(added.map(recipientKey));
        form.setFieldValue("recipients", (selected) =>
          selected.filter((entry) => !completed.has(recipientKey(entry))),
        );
      });
    },
    onSubmitInvalid: () => document.getElementById("add-member-people")?.focus(),
  });
  const recipients = useSelector(form.store, (state) => state.values.recipients);
  let copy = addCopy.agents;
  if (allowEmail) copy = channel ? addCopy.members : addCopy.invite;
  const unfinished =
    unfinishedRecipient.message && (copy.unfinished ?? unfinishedRecipient.message);
  const invited = invitedRecipients(recipients).length;
  const target = allowEmail ? "people and agents" : "agents";
  const title = name ? `Add ${target} to ${name}` : `Add ${target}`;
  const peopleLabel = recipients.length > 1 ? `Add ${recipients.length} people` : "Add people";
  return (
    <FormDialog
      title={title}
      description={copy.description}
      saveLabel={allowEmail ? peopleLabel : "Add agents"}
      pending={pending}
      disabled={!recipients.length && !unfinishedRecipient.pendingText.trim()}
      status={recipients.length ? `${recipients.length} chosen` : null}
      error={error}
      errorDescription={
        error instanceof AddMembersError
          ? `${error.completed.length ? `${error.completed.length} added. ` : ""}${actionErrorMessage(
              error.cause instanceof Error ? error.cause : new Error(),
              "We couldn’t add everyone. Review the remaining people and try again.",
            )}`
          : "We couldn’t load people to add. Try again."
      }
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (unfinishedRecipient.refuse()) return;
        return form.handleSubmit();
      }}
    >
      <form.Field name="recipients">
        {(field) => {
          const invalid = !field.state.meta.isValid || !!unfinished;
          return (
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor="add-member-people" className="sr-only">
                People and agents
              </FieldLabel>
              <PeoplePicker
                id="add-member-people"
                people={people}
                agents={agents}
                allowEmail={allowEmail && !channel}
                value={field.state.value}
                placeholder={copy.placeholder}
                disabled={pending}
                invalid={invalid}
                describedBy={invalid ? "add-member-people-error" : undefined}
                onValueChange={field.handleChange}
                onPendingTextChange={unfinishedRecipient.onPendingTextChange}
                onBlur={field.handleBlur}
              />
              {unfinished ? (
                <FieldError id="add-member-people-error">{unfinished}</FieldError>
              ) : (
                invalid && (
                  <FieldError id="add-member-people-error" errors={field.state.meta.errors} />
                )
              )}
            </Field>
          );
        }}
      </form.Field>
      {invited > 0 && (
        <form.Field name="shareHistory">
          {(field) => (
            <ShareHistoryField
              id="add-sharing-history"
              invited={invited}
              channel={channel}
              checked={field.state.value}
              onCheckedChange={field.handleChange}
              disabled={pending}
            />
          )}
        </form.Field>
      )}
    </FormDialog>
  );
}
