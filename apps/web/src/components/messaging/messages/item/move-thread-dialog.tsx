import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useId, useState } from "react";

import type { Message } from "@/api/messaging/requests";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import { useMoveThread } from "@/queries/messaging/messages/mutations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { toast } from "sonner";

/** Moves a top-level message and all its replies to another channel of the workspace. */
export function MoveThreadDialog({
  message,
  onClose,
  onRestoreFocus,
}: {
  message: Message;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const fieldId = useId();
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const move = useMoveThread(organizationId, message.conversationId, message.id);
  const [destinationId, setDestinationId] = useState<string>();
  // The server refuses shared channels, so they are not offered.
  const channels = (conversations.data ?? []).filter(
    (conversation) =>
      conversation.kind === "channel" &&
      !conversation.partner &&
      conversation.canPost &&
      conversation.id !== message.conversationId,
  );
  const destination = channels.find((channel) => channel.id === destinationId);
  let placeholder = "Choose a channel";
  if (conversations.isPending) placeholder = "Loading channels…";
  else if (conversations.error) placeholder = "Couldn’t load channels";
  else if (!channels.length) placeholder = "No other channel";
  return (
    <FormDialog
      title="Move thread to another channel"
      description="The message and all its replies move together. They keep their authors, times, reactions, and files."
      saveLabel="Move thread"
      pending={move.isPending}
      disabled={!destination}
      error={move.error}
      errorDescription="The thread couldn’t be moved. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (!destination) return;
        move.mutate(destination.id, {
          onSuccess: () => {
            toast.success(`Thread moved to ${conversationTextLabel(destination)}`, {
              action: {
                label: "Open",
                onClick: () =>
                  void navigate(messageLink(organizationId, destination.id, message.id)),
              },
            });
            onClose();
          },
        });
      }}
    >
      <Field>
        <FieldLabel htmlFor={fieldId}>Channel</FieldLabel>
        <OptionSelect
          value={destinationId}
          onChange={setDestinationId}
          disabled={!channels.length}
          options={channels.map((channel) => ({
            value: channel.id,
            label: conversationTextLabel(channel),
          }))}
          trigger={{ id: fieldId, className: "w-full" }}
          placeholder={placeholder}
        />
        <FieldDescription>
          Everyone who can read the new channel can read the thread. People who are not members
          there keep their messages but lose access to them. Channels shared with other
          organizations are not listed.
        </FieldDescription>
      </Field>
    </FormDialog>
  );
}
