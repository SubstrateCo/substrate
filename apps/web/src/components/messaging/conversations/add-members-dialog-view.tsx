import type {
  PickedRecipient,
  PickerAgent,
  PickerPerson,
} from "@substrate/contracts/people/picker";

import { useState } from "react";

import { ShareHistoryField } from "./share-history-field";
import { useUnfinishedRecipient } from "./use-unfinished-recipient";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/form-dialog";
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
  const [recipients, setRecipients] = useState<PickedRecipient[]>([]);
  const [shareHistory, setShareHistory] = useState(false);
  const unfinishedRecipient = useUnfinishedRecipient("add-member-people");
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
        if (!recipients.length) {
          document.getElementById("add-member-people")?.focus();
          return;
        }
        onSubmit(recipients, invited > 0 && shareHistory, (added) => {
          const completed = new Set(added.map(recipientKey));
          setRecipients((selected) =>
            selected.filter((entry) => !completed.has(recipientKey(entry))),
          );
        });
      }}
    >
      <Field data-invalid={!!unfinished}>
        <FieldLabel htmlFor="add-member-people" className="sr-only">
          People and agents
        </FieldLabel>
        <PeoplePicker
          id="add-member-people"
          people={people}
          agents={agents}
          allowEmail={allowEmail && !channel}
          value={recipients}
          placeholder={copy.placeholder}
          disabled={pending}
          invalid={!!unfinished}
          describedBy={unfinished ? "add-member-people-error" : undefined}
          onValueChange={setRecipients}
          onPendingTextChange={unfinishedRecipient.onPendingTextChange}
        />
        {unfinished && <FieldError id="add-member-people-error">{unfinished}</FieldError>}
      </Field>
      {invited > 0 && (
        <ShareHistoryField
          id="add-sharing-history"
          invited={invited}
          channel={channel}
          checked={shareHistory}
          onCheckedChange={setShareHistory}
          disabled={pending}
        />
      )}
    </FormDialog>
  );
}
