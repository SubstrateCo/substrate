import { Fragment, useRef } from "react";

import type { MessageAction } from "./message-actions";
import { EmojiPicker } from "@/components/messaging/composer/emoji-picker";
import { useQuickReactions } from "@/components/messaging/composer/quick-reactions";
import type { Message } from "@/components/messaging/types";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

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
        {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Keep the last action clear of the phone's home indicator; the minimum uses the spacing token. */}
        <div className="flex flex-col px-2 pt-2 pb-[max(--spacing(2),env(safe-area-inset-bottom))]">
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
