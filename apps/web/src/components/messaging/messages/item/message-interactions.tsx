import { Fragment, useRef, type ReactNode, type RefObject } from "react";

import type { MessageAction } from "./message-actions";
import type { Message as ApiMessage } from "@/api/messaging/requests";
import { ThreadWorkingSummary } from "@/components/agent-work/conversation/header-activity";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { EmojiPicker } from "@/components/messaging/composer/emoji/emoji-picker";
import { useQuickReactions } from "@/components/messaging/composer/emoji/quick-reactions";
import { MessageReaction } from "@/components/messaging/messages/reactions/message-reaction";
import type { Message } from "@/components/messaging/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useOpenedOnce } from "@/hooks/use-opened-once";
import { Ellipsis, MessageSquare } from "lucide-react";

export function MessageToolbar({
  message,
  onReact,
  pending,
  onThread,
  actions,
}: {
  message: Message;
  onReact?: (emoji: string) => void;
  pending: boolean;
  onThread?: (id: string) => void;
  actions?: ReactNode;
}) {
  const quickReactions = useQuickReactions();
  const canReact = onReact && !message.deletedAt;
  return (
    <div
      role="group"
      aria-label="Message actions"
      className="absolute -top-5 right-4 z-10 flex w-fit items-center gap-0.5 rounded-lg border bg-popover p-0.5 text-popover-foreground opacity-0 shadow-raised transition-opacity duration-100 group-[:hover]/message:opacity-100 group-has-focus-visible/message:opacity-100 has-data-[state=open]:opacity-100 motion-reduce:transition-none max-md:max-w-full max-md:flex-wrap pointer-coarse:hidden"
    >
      {canReact &&
        quickReactions.map(({ emoji, name }) => {
          const reacted = message.reactions.some(
            (reaction) => reaction.emoji === emoji && reaction.reacted,
          );
          const label = reacted ? `Remove ${name} reaction` : `React with ${name}`;
          return (
            <ActionTooltip key={emoji} label={label}>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={label}
                disabled={pending}
                onClick={() => onReact(emoji)}
              >
                <span aria-hidden="true" className="text-lg leading-none">
                  {emoji}
                </span>
              </Button>
            </ActionTooltip>
          );
        })}
      {canReact && (
        <EmojiPicker label="React to message" size="icon" onSelect={onReact} disabled={pending} />
      )}
      {onThread && (
        <IconAction
          label="Reply in thread"
          type="button"
          size="icon"
          onClick={() => onThread(message.id)}
        >
          <MessageSquare aria-hidden="true" />
        </IconAction>
      )}
      {actions}
    </div>
  );
}

export function MessageReactions({
  message,
  onReact,
  pending,
  onThread,
  unreadReplies = 0,
  onViewAll,
}: {
  message: ApiMessage;
  onReact?: (emoji: string) => void;
  pending: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
  onViewAll: (emoji: string, trigger: HTMLButtonElement | null) => void;
}) {
  const replies = onThread ? message.replyCount : 0;
  if (!message.reactions.length && !replies)
    return onThread ? (
      <ThreadWorkingSummary threadId={message.id} onOpen={() => onThread(message.id)} />
    ) : null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {message.reactions.map((reaction) => (
        <span key={reaction.emoji}>
          <MessageReaction
            message={message}
            reaction={reaction}
            onReact={onReact}
            pending={pending}
            onViewAll={onViewAll}
          />
        </span>
      ))}
      {onThread && (
        <MessageRepliesLink message={message} onThread={onThread} unreadReplies={unreadReplies} />
      )}
    </div>
  );
}

export function MessageRepliesLink({
  message,
  onThread,
  unreadReplies = 0,
}: {
  message: ApiMessage;
  onThread: (id: string) => void;
  unreadReplies?: number;
}) {
  const replies = message.replyCount;
  const repliesLabel = `${replies} ${replies === 1 ? "reply" : "replies"}`;
  return (
    <>
      {replies > 0 && (
        <Button
          type="button"
          size="xs"
          variant="link"
          aria-label={unreadReplies ? `${repliesLabel}, ${unreadReplies} new` : undefined}
          onClick={() => onThread(message.id)}
        >
          <MessageSquare aria-hidden="true" />
          <span className="tabular-nums">{repliesLabel}</span>
          {!!unreadReplies && (
            <CountBadge aria-hidden>{`${badgeCount(unreadReplies)} new`}</CountBadge>
          )}
        </Button>
      )}
      <ThreadWorkingSummary threadId={message.id} onOpen={() => onThread(message.id)} />
    </>
  );
}

export function MessageActionSheet({
  open,
  onOpenChange,
  message,
  onReact,
  pending,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: Message;
  onReact?: (emoji: string) => void;
  pending: boolean;
  actions: MessageAction[][];
}) {
  const quickReactions = useQuickReactions();
  const ran = useRef<{ after?: () => void } | null>(null);
  const canReact = onReact && !message.deletedAt;
  const groups = actions.filter((group) => group.length);
  const choose = (action: MessageAction) => {
    ran.current = action.afterClose ? { after: action.onSelect } : {};
    if (!action.afterClose) action.onSelect();
    onOpenChange(false);
  };
  const react = (emoji: string) => {
    onReact?.(emoji);
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          const chosen = ran.current;
          ran.current = null;
          if (!chosen) return;
          // The chosen action owns focus now: a dialog it opened, or what runs next.
          event.preventDefault();
          chosen.after?.();
        }}
      >
        <SheetTitle className="sr-only">Message actions</SheetTitle>
        {canReact && (
          <div
            role="group"
            aria-label="Reactions"
            className="flex items-center gap-1 border-b p-3 pr-14"
          >
            {quickReactions.map(({ emoji, name }) => {
              const reacted = message.reactions.some(
                (reaction) => reaction.emoji === emoji && reaction.reacted,
              );
              return (
                <Button
                  key={emoji}
                  type="button"
                  variant="ghost"
                  size="icon-lg"
                  className="size-11"
                  aria-label={reacted ? `Remove ${name} reaction` : `React with ${name}`}
                  aria-pressed={reacted}
                  disabled={pending}
                  onClick={() => react(emoji)}
                >
                  <span aria-hidden="true" className="text-2xl leading-none">
                    {emoji}
                  </span>
                </Button>
              );
            })}
            <EmojiPicker
              label="React to message"
              size="icon-lg"
              onSelect={react}
              disabled={pending}
            />
          </div>
        )}
        <div className="flex flex-col px-2 pt-2 pb-safe-2">
          {groups.map((group, index) => (
            <Fragment key={group[0]!.label}>
              {index > 0 && <Separator className="my-1" />}
              {group.map((action) => {
                const Icon = action.icon;
                return (
                  <Button
                    key={action.label}
                    type="button"
                    variant={action.destructive ? "destructive-ghost" : "property"}
                    size="selection"
                    className="w-full justify-start"
                    disabled={action.disabled}
                    onClick={() => choose(action)}
                  >
                    <Icon aria-hidden="true" />
                    {action.label}
                  </Button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function MessageActionsMenu({
  actions,
  trigger,
}: {
  actions: MessageAction[][];
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  // An afterClose action, such as opening the inline editor, runs once the menu has closed.
  // While the menu is open, its focus trap would pull focus back from the editor.
  const afterClose = useRef<(() => void) | null>(null);
  const groups = actions.filter((group) => group.length);
  // Every message has this menu; its content mounts when a menu first opens.
  const [opened, onOpenChange] = useOpenedOnce();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <ActionTooltip label="More message actions">
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            size="icon"
            variant="ghost"
            aria-label="More message actions"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      {opened && (
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            const next = afterClose.current;
            if (!next) return;
            afterClose.current = null;
            event.preventDefault();
            next();
          }}
        >
          {groups.map((group, index) => (
            <Fragment key={group[0]!.label}>
              {index > 0 && <DropdownMenuSeparator />}
              {group.map(({ label, icon: Icon, onSelect, destructive, afterClose: deferred }) => (
                <DropdownMenuItem
                  key={label}
                  variant={destructive ? "destructive" : "default"}
                  onSelect={() => {
                    if (deferred) afterClose.current = onSelect;
                    else onSelect();
                  }}
                >
                  <Icon aria-hidden="true" /> {label}
                </DropdownMenuItem>
              ))}
            </Fragment>
          ))}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}
