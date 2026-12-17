import { Fragment, useContext, useRef, type ReactNode, type RefObject } from "react";

import { ReplyTarget } from "../../threads/reply-target";
import { messageAuthor, messageAuthorName } from "../message-author";
import type { MessageAction } from "./message-actions";
import type { Message } from "@/api/messaging/requests";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { EmojiPicker } from "@/components/messaging/composer/emoji/emoji-picker";
import { useQuickReactions } from "@/components/messaging/composer/emoji/quick-reactions";
import { MessageReaction } from "@/components/messaging/messages/reactions/message-reaction";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useOpenedOnce } from "@/hooks/use-opened-once";
import { plainReferenceText } from "@/lib/messaging/reference-token";
import { MessageSquare, Reply } from "lucide-react";

type ReactionProps = {
  message: Message;
  onReact?: (emoji: string) => void;
  pending: boolean;
};

function QuickReactions({
  message,
  onReact,
  pending,
  touch = false,
}: ReactionProps & { touch?: boolean }) {
  const quickReactions = useQuickReactions();
  if (!onReact || message.deletedAt) return null;
  const size = touch ? "icon-touch" : "icon";
  return (
    <>
      {quickReactions.map(({ emoji, name }) => {
        const reacted = message.reactions.some(
          (reaction) => reaction.emoji === emoji && reaction.reacted,
        );
        const label = reacted ? `Remove ${name} reaction` : `React with ${name}`;
        const button = (
          <Button
            key={emoji}
            type="button"
            variant="ghost"
            size={size}
            aria-label={label}
            aria-pressed={touch ? reacted : undefined}
            disabled={pending}
            onClick={() => onReact(emoji)}
          >
            <span
              aria-hidden="true"
              className={touch ? "text-2xl leading-none" : "text-lg leading-none"}
            >
              {emoji}
            </span>
          </Button>
        );
        return touch ? (
          button
        ) : (
          <ActionTooltip key={emoji} label={label}>
            {button}
          </ActionTooltip>
        );
      })}
      <EmojiPicker
        label="React to message"
        size={touch ? "icon-lg" : "icon"}
        onSelect={onReact}
        disabled={pending}
      />
    </>
  );
}

export function MessageToolbar({
  onThread,
  actions,
  ...reactions
}: ReactionProps & {
  onThread?: (id: string) => void;
  actions?: ReactNode;
}) {
  const reply = useContext(ReplyTarget);
  return (
    <div
      role="group"
      aria-label="Message actions"
      className="absolute -top-5 right-4 z-10 flex w-fit items-center gap-0.5 rounded-lg border bg-popover p-0.5 text-popover-foreground opacity-0 shadow-raised transition-opacity duration-100 group-has-focus-visible/message:opacity-100 group-[:hover]/message:opacity-100 has-data-[state=open]:opacity-100 motion-reduce:transition-none max-md:max-w-full max-md:flex-wrap pointer-coarse:hidden"
    >
      <QuickReactions {...reactions} />
      {reply && !reactions.message.deletedAt && (
        <IconAction
          label="Reply to this message"
          type="button"
          size="icon"
          onClick={() => reply(reactions.message.id)}
        >
          <Reply aria-hidden="true" />
        </IconAction>
      )}
      {onThread && (
        <IconAction
          label="Reply in thread"
          type="button"
          size="icon"
          onClick={() => onThread(reactions.message.id)}
        >
          <MessageSquare aria-hidden="true" />
        </IconAction>
      )}
      {actions}
    </div>
  );
}

export function MessageReactions({
  onThread,
  unreadReplies = 0,
  ...reactions
}: ReactionProps & {
  onThread?: (id: string) => void;
  unreadReplies?: number;
  onViewAll: (emoji: string, trigger: HTMLButtonElement | null) => void;
}) {
  const { message } = reactions;
  const replies = onThread ? message.replyCount : 0;
  if (!message.reactions.length && !replies) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {message.reactions.map((reaction) => (
        <span key={reaction.emoji}>
          <MessageReaction {...reactions} reaction={reaction} />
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
  message: Message;
  onThread: (id: string) => void;
  unreadReplies?: number;
}) {
  const replies = message.replyCount;
  if (!replies) return null;
  const repliesLabel = `${replies} ${replies === 1 ? "reply" : "replies"}`;
  return (
    <Button
      type="button"
      size="xs"
      variant="link"
      aria-label={unreadReplies ? `${repliesLabel}, ${unreadReplies} new` : undefined}
      onClick={() => onThread(message.id)}
    >
      <MessageSquare aria-hidden="true" />
      <span className="tabular-nums">{repliesLabel}</span>
      {!!unreadReplies && <CountBadge aria-hidden>{`${badgeCount(unreadReplies)} new`}</CountBadge>}
    </Button>
  );
}

export function MessageActionSheet({
  open,
  onOpenChange,
  message,
  onReact,
  pending,
  actions,
}: ReactionProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: MessageAction[][];
}) {
  const ran = useRef<{ after?: () => void } | null>(null);
  const [opened] = useOpenedOnce(open);
  if (!opened) return null;
  const canReact = onReact && !message.deletedAt;
  const shortcuts = actions.flat().filter((action) => action.shortcut);
  const groups = actions
    .map((group) => group.filter((action) => !action.shortcut))
    .filter((group) => group.length);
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
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus();
        }}
        onCloseAutoFocus={(event) => {
          const chosen = ran.current;
          ran.current = null;
          if (!chosen) return;
          // The chosen action owns focus now: a dialog it opened, or what runs next.
          event.preventDefault();
          chosen.after?.();
        }}
      >
        <div className="sr-only">
          <SheetTitle>Message actions</SheetTitle>
        </div>
        <div className="flex shrink-0 items-center gap-3 py-3 pr-14 pl-4">
          <ActorAvatar actor={messageAuthor(message)} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="truncate font-medium">{messageAuthorName(message)}</span>
              <Timestamp
                value={message.createdAt}
                format="time"
                className="shrink-0 text-xs text-muted-foreground"
              />
            </div>
            <p className="truncate text-sm text-muted-foreground">
              {message.deletedAt
                ? "Message deleted"
                : plainReferenceText(message.body).trim() || "Attachment"}
            </p>
          </div>
        </div>
        <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pb-safe-3">
          {canReact && (
            <div
              role="group"
              aria-label="Reactions"
              className="mb-3 flex shrink-0 items-center justify-evenly overflow-x-auto rounded-full bg-muted px-2 py-1 [&>button]:shrink-0"
            >
              <QuickReactions touch message={message} onReact={react} pending={pending} />
            </div>
          )}
          {shortcuts.length > 0 && (
            <div className="mb-2 flex shrink-0 gap-2">
              {shortcuts.map((action) => {
                const Icon = action.icon;
                return (
                  <div key={action.label} className="grid min-w-0 flex-1 shrink-0 grid-cols-1">
                    <Button
                      type="button"
                      variant={
                        action.shortcut === "Copy" || action.shortcut === "Share link"
                          ? "outline"
                          : "accent"
                      }
                      size="selection"
                      aria-label={action.label}
                      disabled={action.disabled}
                      onClick={() => choose(action)}
                    >
                      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
                      <span className="flex min-w-0 flex-col items-center gap-[inherit]">
                        <Icon aria-hidden="true" className="size-5" />
                        <span className="mt-1 text-xs text-balance whitespace-normal">
                          {action.shortcut}
                        </span>
                      </span>
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          {groups.map((group, index) => (
            <Fragment key={group[0]!.label}>
              {index > 0 && (
                <div className="my-1 shrink-0">
                  <Separator />
                </div>
              )}
              {group.map((action) => {
                const Icon = action.icon;
                return (
                  <div key={action.label} className="grid min-w-0 grid-cols-1">
                    <Button
                      type="button"
                      variant={action.destructive ? "destructive-ghost" : "property"}
                      size="selection"
                      disabled={action.disabled}
                      onClick={() => choose(action)}
                    >
                      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
                      <span className="flex w-full min-w-0 items-center gap-[inherit]">
                        <Icon aria-hidden="true" />
                        {action.label}
                      </span>
                    </Button>
                  </div>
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
  // While the menu is open, its focus trap would pull focus back from the editor.
  const { later, onCloseAutoFocus } = useAfterClose();
  const groups = actions.filter((group) => group.length);
  const [opened, onOpenChange] = useOpenedOnce();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <MoreActionsTrigger
        label="More message actions"
        triggerRef={trigger}
        type="button"
        size="icon"
      />
      {opened && (
        <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
          {groups.map((group, index) => (
            <Fragment key={group[0]!.label}>
              {index > 0 && <DropdownMenuSeparator />}
              {group.map(({ label, icon: Icon, onSelect, destructive, afterClose: deferred }) => (
                <DropdownMenuItem
                  key={label}
                  variant={destructive ? "destructive" : "default"}
                  onSelect={() => {
                    if (deferred) later(onSelect);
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
