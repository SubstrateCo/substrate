import { messagingLimits } from "@substrate/contracts/messaging/input";

import type { ReactNode } from "react";

import { AttachmentDraftMedia } from "@/components/attachments/attachment-draft-media";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { OptionSelect, type SelectOption } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Item, ItemContent } from "@/components/ui/item";
import { Textarea } from "@/components/ui/textarea";

export function ShareForm({
  files = [],
  body,
  workspaceId,
  conversationId,
  workspaces,
  conversations,
  needsSwitch,
  locked,
  pending,
  error,
  conversationStatus,
  canSend,
  onBodyChange,
  onBodyBlur,
  onWorkspaceChange,
  onConversationChange,
  onSwitch,
  onSend,
  onCancel,
  onRetryConversations,
  recentChannels,
  switchDestination,
}: {
  files?: File[];
  body: string;
  workspaceId: string;
  conversationId: string;
  workspaces: SelectOption<string>[];
  conversations: SelectOption<string>[];
  needsSwitch: boolean;
  locked: boolean;
  pending: boolean;
  error: Error | null;
  conversationStatus: "pending" | "error" | "success";
  canSend: boolean;
  onBodyChange: (body: string) => void;
  onBodyBlur: () => void;
  onWorkspaceChange: (id: string) => void;
  onConversationChange: (id: string) => void;
  onSwitch: () => void;
  onSend: () => void;
  onCancel: () => void;
  onRetryConversations: () => void;
  recentChannels: ReactNode;
  switchDestination?: string;
}) {
  const disabled = locked || pending;
  const hasFiles = files.length > 0;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      <Field>
        <FieldLabel htmlFor="share-workspace">Workspace</FieldLabel>
        <OptionSelect
          value={workspaceId || undefined}
          onChange={onWorkspaceChange}
          options={workspaces}
          disabled={disabled}
          trigger={{ id: "share-workspace", width: "fill", touchTarget: "medium" }}
          content={{ touchTarget: "medium" }}
          placeholder="Choose a workspace"
        />
        {needsSwitch && (
          <FieldDescription>
            {switchDestination && <>Continue to {switchDestination}. </>}
            Switching also changes the workspace in your other Substrate tabs.
          </FieldDescription>
        )}
      </Field>
      {!needsSwitch && workspaceId && (
        <Field>
          <FieldLabel htmlFor="share-conversation">Conversation</FieldLabel>
          <OptionSelect
            value={conversationId || undefined}
            onChange={onConversationChange}
            options={conversations}
            disabled={disabled || !conversations.length}
            trigger={{ id: "share-conversation", width: "fill", touchTarget: "medium" }}
            content={{ touchTarget: "medium" }}
            placeholder={
              conversationStatus === "pending" ? "Loading conversations…" : "Choose a conversation"
            }
          />
          {conversationStatus === "error" && (
            <FieldDescription>
              Couldn’t load conversations.{" "}
              <Button type="button" variant="link" size="sm" onClick={onRetryConversations}>
                Try again
              </Button>
            </FieldDescription>
          )}
          {conversationStatus === "success" && !conversations.length && (
            <FieldDescription>No conversations are available for sending.</FieldDescription>
          )}
        </Field>
      )}
      {recentChannels}
      {hasFiles && (
        <ul aria-label="Shared files" className="space-y-2">
          {files.map((file, index) => (
            <Item key={`${index}-${file.name}`} asChild size="xs" mediaSize="compact" wrap="never">
              <li>
                <AttachmentDraftMedia file={file} compact />
                <ItemContent>
                  <span className="truncate" title={file.name}>
                    {file.name}
                  </span>
                </ItemContent>
              </li>
            </Item>
          ))}
        </ul>
      )}
      <Field>
        <FieldLabel htmlFor="share-body">{hasFiles ? "Caption (optional)" : "Message"}</FieldLabel>
        <Textarea
          id="share-body"
          rows={3}
          value={body}
          maxLength={messagingLimits.body}
          disabled={disabled}
          onChange={(event) => onBodyChange(event.target.value)}
          onBlur={onBodyBlur}
        />
        {locked && (
          <FieldDescription>
            A send was attempted. Retry the same message and destination to avoid duplicates.
            Cancelling does not undo a message that already reached the server.
          </FieldDescription>
        )}
      </Field>
      <FormMessage error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          touchTarget="medium"
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        {error && (
          <Button
            touchTarget="medium"
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => window.location.reload()}
          >
            Reload
          </Button>
        )}
        {needsSwitch ? (
          <PendingButton touchTarget="medium" type="button" pending={pending} onClick={onSwitch}>
            Switch workspace to continue
          </PendingButton>
        ) : (
          <div className="grid flex-1 shrink-0 grid-cols-1">
            <PendingButton touchTarget="medium" type="submit" pending={pending} disabled={!canSend}>
              {locked ? "Retry send" : "Send message"}
            </PendingButton>
          </div>
        )}
      </div>
    </form>
  );
}
