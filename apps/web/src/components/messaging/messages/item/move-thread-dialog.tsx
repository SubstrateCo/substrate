import { useQuery, type QueryStatus } from "@tanstack/react-query";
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
import { conversationsQueryOptions, messagesQueryOptions } from "@/queries/messaging/options";
import { toast } from "sonner";

function conversationPlaceholder(status: QueryStatus, count: number) {
  if (status === "pending") return "Loading conversations…";
  if (status === "error") return "Couldn’t load conversations";
  return count ? "Choose a conversation" : "No conversation available";
}

const threadDescriptions = {
  pending: "Loading recent threads…",
  error: "Threads could not be loaded. You can still move to the top level.",
  success:
    "Choose the top level or a recent thread. Threads anchoring agent work or a fixed task discussion can move whole, but cannot merge.",
};

/** Move a message or whole thread without copying its content. */
export function MoveThreadDialog({
  message,
  onClose,
  onRestoreFocus,
}: {
  message: Message;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const fieldId = useId();
  const threadFieldId = useId();
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const move = useMoveThread(organizationId, message.conversationId, message.id);
  const [destinationId, setDestinationId] = useState<string>();
  const [threadId, setThreadId] = useState<string>();
  // Partner conversations cannot be either end of a transfer.
  const destinations = (conversations.data ?? []).filter(
    (conversation) => !conversation.partner && conversation.canPost,
  );
  const destination = destinations.find((conversation) => conversation.id === destinationId);
  const messages = useQuery(messagesQueryOptions(organizationId, destination?.id));
  const threads = (messages.data ?? []).filter((root) => root.id !== message.id && !root.deletedAt);
  const unchanged =
    destinationId === message.conversationId && threadId === (message.threadId ?? undefined);
  const canMove =
    destination && !unchanged && (!threadId || threads.some((root) => root.id === threadId));
  return (
    <FormDialog
      title={message.threadId ? "Move message" : "Move thread"}
      description="A root message takes all its replies. Messages keep their authors, times, reactions, and files."
      saveLabel="Move"
      pending={move.isPending}
      disabled={!canMove}
      error={move.error}
      errorDescription="The thread couldn’t be moved. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (!canMove) return;
        move.mutate(
          { conversationId: destination.id, threadId },
          {
            onSuccess: () => {
              toast.success(`Moved to ${conversationTextLabel(destination)}`, {
                action: {
                  label: "Open",
                  onClick: () =>
                    void navigate(
                      messageLink(organizationId, destination.id, message.id, undefined, "auto"),
                    ),
                },
              });
              onClose();
            },
          },
        );
      }}
    >
      <Field>
        <FieldLabel htmlFor={fieldId}>Conversation</FieldLabel>
        <OptionSelect
          value={destinationId}
          onChange={(id) => {
            setDestinationId(id);
            setThreadId(undefined);
          }}
          disabled={!destinations.length}
          options={destinations.map((conversation) => ({
            value: conversation.id,
            label: conversationTextLabel(conversation),
          }))}
          trigger={{ id: fieldId, width: "fill" }}
          placeholder={conversationPlaceholder(conversations.status, destinations.length)}
        />
        <FieldDescription>
          Everyone who can open the destination can read the moved messages. Moving does not add
          members. Partner-shared conversations are not listed.
        </FieldDescription>
      </Field>
      {destination && (
        <Field>
          <FieldLabel htmlFor={threadFieldId}>Place</FieldLabel>
          <OptionSelect
            value={threadId ?? "top_level"}
            onChange={(id) => setThreadId(id === "top_level" ? undefined : id)}
            options={[
              { value: "top_level", label: "Top level" },
              ...threads.map((root) => ({
                value: root.id,
                label: `${root.authorName}: ${root.body.slice(0, 100) || "Message with attachments"}`,
              })),
            ]}
            trigger={{ id: threadFieldId, width: "fill" }}
          />
          <FieldDescription>{threadDescriptions[messages.status]}</FieldDescription>
        </Field>
      )}
    </FormDialog>
  );
}
