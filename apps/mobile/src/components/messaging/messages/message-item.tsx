import { attachedWork } from "@substrate/contracts/messaging/references";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { CallMessage } from "./call-message";
import { MessageActionsSheet, type MessageAction } from "./message-actions-sheet";
import { MessageAttachments } from "./message-attachments";
import { MessageBody } from "./message-body";
import { MessagePanel, type Panel } from "./message-panels";
import { MessageReplies, MessageRow } from "./message-row";
import { MessageReactions } from "./reactions/message-reactions";
import { LinkedWorkList } from "./record-links/linked-work-list";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { messageTime } from "@/features/messaging/format";
import { messageURL } from "@/features/messaging/links";
import { useMessageRowMutations } from "@/features/messaging/queries/messages/use-message-mutations";
import { useMessagingApps } from "@/features/messaging/queries/use-reference-search";
import {
  linkedWorkTarget,
  referenceLabels,
  resolveReferences,
  type ResolvedReference,
} from "@/features/messaging/references/resolve-references";
import type {
  Message,
  MessageContext,
  MessageSource,
  MessagingConversationTarget,
} from "@/features/messaging/types";
import { ErrorState } from "@/features/records/ui/states";
import type { RecordTarget } from "@/lib/navigation";
import { captureToast } from "@/lib/toast";
import * as Clipboard from "expo-clipboard";
import {
  ArrowRightLeft,
  Building2,
  CircleCheck,
  Copy,
  Link2,
  ListTodo,
  MessageSquare,
  MessagesSquare,
  Pencil,
  RotateCcw,
  Smile,
  Trash2,
} from "lucide-react-native";

export type MessageNavigation = {
  onOpenRecord: (target: RecordTarget) => void;
  onOpenThread?: (threadId: string) => void;
  onOpenConversation?: (target: MessagingConversationTarget) => void;
  onOpenProfile: (actorId: string) => void;
  onCreateFromMessage?: (source: MessageSource) => void;
  /** Opens a message in another conversation, as after its thread moved there. */
  onOpenMessage?: (conversationId: string, messageId: string) => void;
  /** Starts reading a thread as the finger lands on its link. */
  onPreloadThread?: (threadId: string) => void;
};

/** Settles an open thread or reopens a settled one. One mutation serves the whole timeline. */
export type SettleThread = {
  pending: boolean;
  toggle: (message: Pick<Message, "id" | "settledAt">) => void;
};

function copy(text: string, copied: string, failed: string) {
  const feedback = captureToast();
  void Clipboard.setStringAsync(text).then(
    () => feedback.success(copied),
    () => feedback.error(failed),
  );
}

export function MessageItem({
  organizationId,
  conversationId,
  message,
  context,
  contextLoading,
  contextError,
  grouped,
  highlighted = false,
  canPost,
  canMoveThread = false,
  unreadReplies,
  presence,
  settle,
  navigation,
  below,
}: {
  organizationId: string;
  conversationId: string;
  message: Message;
  context?: MessageContext;
  contextLoading: boolean;
  contextError?: Error | null;
  grouped: boolean;
  highlighted?: boolean;
  canPost: boolean;
  /** Top-level messages can move, with their replies, to another channel. */
  canMoveThread?: boolean;
  unreadReplies?: number;
  presence?: ReactNode;
  settle?: SettleThread;
  navigation: MessageNavigation;
  /** Shown under the message, such as the agent work placed there. */
  below?: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel>();
  const { react, unlink } = useMessageRowMutations(organizationId, message.id);
  const references = resolveReferences(context);
  const deleted = !!message.deletedAt;
  const live = !deleted;
  const isRoot = !message.threadId;
  const apps = useMessagingApps(organizationId);

  const canOpen = (reference: ResolvedReference) => {
    const destination = reference.destination;
    if (!destination) return false;
    if (destination.type !== "conversation") return true;
    const { target } = destination;
    if (target.conversationId === conversationId)
      return !!target.threadId && !!navigation.onOpenThread;
    return !!navigation.onOpenConversation;
  };
  const open = (reference: ResolvedReference) => {
    const destination = reference.destination;
    if (!destination) return;
    if (destination.type === "record") navigation.onOpenRecord(destination.target);
    else if (destination.type === "profile") navigation.onOpenProfile(destination.actorId);
    else if (destination.target.conversationId === conversationId) {
      if (destination.target.threadId) navigation.onOpenThread?.(destination.target.threadId);
    } else navigation.onOpenConversation?.(destination.target);
  };

  const modifiable = canPost && message.canModify;
  const create = navigation.onCreateFromMessage;
  const source = { organizationId, conversationId, messageId: message.id };
  const main: (MessageAction | false | undefined)[] = [
    isRoot &&
      live &&
      !!navigation.onOpenThread && {
        label: "Reply in thread",
        icon: MessageSquare,
        onPress: () => navigation.onOpenThread?.(message.id),
      },
    live && {
      label: "Copy message",
      icon: Copy,
      onPress: () => copy(message.body, "Message copied", "Couldn't copy message"),
    },
    message.reactions.length > 0 && {
      label: "View reactions",
      icon: Smile,
      onPress: () => setPanel({ kind: "reactions", emoji: "" }),
    },
    canPost &&
      live && { label: "Link records", icon: Link2, onPress: () => setPanel({ kind: "link" }) },
    canPost &&
      live &&
      isRoot &&
      !!settle &&
      (message.settledAt
        ? { label: "Reopen thread", icon: RotateCcw, onPress: () => settle.toggle(message) }
        : { label: "Settle thread", icon: CircleCheck, onPress: () => settle.toggle(message) }),
    canPost &&
      live &&
      isRoot &&
      canMoveThread && {
        label: "Move to channel…",
        icon: ArrowRightLeft,
        onPress: () => setPanel({ kind: "move" }),
      },
    {
      label: "Copy message link",
      icon: Copy,
      onPress: () =>
        copy(
          messageURL(organizationId, conversationId, message.id),
          "Link copied",
          "Couldn't copy link",
        ),
    },
    modifiable && {
      label: "Edit message",
      icon: Pencil,
      onPress: () => setPanel({ kind: "edit" }),
    },
  ];
  // Creating work from a message is a mobile shortcut to the Tasks and CRM forms that web opens
  // from its own record links.
  const work: (MessageAction | false)[] = [
    !!create &&
      live &&
      apps.enabled("tasks") && {
        label: "Create task",
        icon: ListTodo,
        onPress: () => create({ ...source, kind: "task" }),
      },
    !!create &&
      live &&
      apps.enabled("crm") && {
        label: "Create CRM record",
        icon: Building2,
        onPress: () => create({ ...source, kind: "crm" }),
      },
    !!create &&
      live &&
      apps.enabled("crm") && {
        label: "Log as interaction",
        icon: MessagesSquare,
        onPress: () => create({ ...source, kind: "interaction" }),
      },
  ];
  const actions: MessageAction[][] = [
    main.filter((action) => !!action),
    work.filter((action) => !!action),
    modifiable
      ? [
          {
            label: "Delete message",
            icon: Trash2,
            destructive: true,
            onPress: () => setPanel({ kind: "delete" }),
          },
        ]
      : [],
  ];
  const canReact = live && canPost;
  const reacted = new Set(
    message.reactions.filter((reaction) => reaction.reacted).map((reaction) => reaction.emoji),
  );
  const onThread =
    isRoot && navigation.onOpenThread ? () => navigation.onOpenThread?.(message.id) : undefined;

  return (
    <>
      <MessageRow
        message={message}
        grouped={grouped}
        highlighted={highlighted}
        presence={presence}
        onActions={() => setPanel({ kind: "actions" })}
        onAuthor={
          message.authorActorEntityId
            ? () => navigation.onOpenProfile(message.authorActorEntityId!)
            : undefined
        }
        footer={
          <MessageReactions
            reactions={message.reactions}
            disabled={!canReact || react.isPending}
            onToggle={(emoji) => react.mutate(emoji)}
            onShowPeople={(emoji) => setPanel({ kind: "reactions", emoji })}
            replies={
              onThread && message.replyCount > 0 ? (
                <MessageReplies
                  count={message.replyCount}
                  unread={unreadReplies}
                  onPress={onThread}
                  onPressIn={
                    navigation.onPreloadThread
                      ? () => navigation.onPreloadThread?.(message.id)
                      : undefined
                  }
                />
              ) : undefined
            }
          />
        }
      >
        {message.meeting ? (
          <CallMessage meeting={message.meeting} conversationId={message.conversationId} />
        ) : null}
        {!message.meeting && message.body ? (
          <MessageBody
            body={message.body}
            references={references}
            loading={contextLoading}
            canOpen={canOpen}
            onOpen={open}
          />
        ) : null}
        <MessageAttachments
          attachments={message.attachments}
          target={{ organizationId, conversationId, messageId: message.id }}
        />
        <LinkedWorkList
          links={attachedWork(context?.links ?? [])}
          pending={unlink.isPending}
          targetFor={linkedWorkTarget}
          onOpen={navigation.onOpenRecord}
          onUnlink={(link) => unlink.mutate(link.entityId)}
        />
        {contextError && message.body.includes("@[") ? (
          <ErrorState compact error={contextError} noun="references" />
        ) : null}
        {message.editedAt ? <Text className="text-xs text-muted-foreground">Edited</Text> : null}
        {message.settledAt ? (
          <SettledNotice
            settledAt={message.settledAt}
            settledByName={message.settledByName ?? null}
            pending={settle?.pending ?? false}
            onReopen={canPost && settle ? () => settle.toggle(message) : undefined}
          />
        ) : null}
        {react.error ? <ErrorState compact error={react.error} noun="the reaction" /> : null}
        {unlink.error ? <ErrorState compact error={unlink.error} noun="the record link" /> : null}
      </MessageRow>
      {below}
      {panel?.kind === "actions" ? (
        <MessageActionsSheet
          canReact={canReact}
          reacted={reacted}
          actions={actions}
          onReact={(emoji) => react.mutate(emoji)}
          onMoreReactions={() => setPanel({ kind: "reaction-picker" })}
          onClose={() => setPanel((current) => (current?.kind === "actions" ? undefined : current))}
        />
      ) : null}
      {panel && panel.kind !== "actions" ? (
        <MessagePanel
          panel={panel}
          organizationId={organizationId}
          conversationId={conversationId}
          message={message}
          labels={referenceLabels(references)}
          linkedIds={(context?.links ?? []).map((link) => link.entityId)}
          reacted={reacted}
          onReact={(emoji) => react.mutate(emoji)}
          onOpenMessage={navigation.onOpenMessage}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
    </>
  );
}

function SettledNotice({
  settledAt,
  settledByName,
  pending,
  onReopen,
}: {
  settledAt: string | Date;
  settledByName: string | null;
  pending: boolean;
  onReopen?: () => void;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-2">
      <Icon as={CircleCheck} className="size-3.5 text-muted-foreground" />
      <Text className="text-xs text-muted-foreground">
        {settledByName ? `Settled by ${settledByName}` : "Settled"}
      </Text>
      <Text className="text-xs text-muted-foreground">{messageTime(settledAt)}</Text>
      {onReopen ? (
        <Button variant="link" size="xs" disabled={pending} onPress={onReopen}>
          <Text>Reopen</Text>
        </Button>
      ) : null}
    </View>
  );
}
