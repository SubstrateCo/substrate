import { emojiCategories, type Emoji } from "@substrate/contracts/messaging/emoji";

import { useRef, useState, type ReactNode } from "react";

import {
  QuickReactions,
  recentEmojis,
  rememberEmoji,
  useQuickReactionSlots,
} from "./quick-reactions";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOpenedOnce } from "@/hooks/interaction/use-opened-once";
import { SmilePlus } from "lucide-react";

const columns = 8;
const allEmojis = emojiCategories.flatMap((category) => category.emojis);

export function QuickReactionProvider({ children }: { children: ReactNode }) {
  const reactions = useQuickReactionSlots().filter((emoji) => emoji !== undefined);
  return <QuickReactions value={reactions}>{children}</QuickReactions>;
}

export function EmojiPicker({
  onSelect,
  disabled,
  label = "Add emoji",
  size = "icon-sm",
}: {
  onSelect: (emoji: string) => void;
  disabled: boolean;
  label?: string;
  size?: "icon-xs" | "icon-sm" | "icon";
}) {
  return (
    <EmojiPopover
      label={label}
      onSelect={(emoji) => {
        rememberEmoji(emoji);
        onSelect(emoji);
      }}
    >
      <Button type="button" variant="ghost" size={size} aria-label={label} disabled={disabled}>
        <SmilePlus />
      </Button>
    </EmojiPopover>
  );
}

export function EmojiPopover({
  label,
  onSelect,
  onRemove,
  children,
}: {
  label: string;
  onSelect: (emoji: string) => void;
  onRemove?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const [panelOpened, preparePanel] = useOpenedOnce(open);
  const [tooltipOpened, onTooltipOpenChange] = useOpenedOnce();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip onOpenChange={onTooltipOpenChange}>
        {/* The popover trigger is outermost so its open state wins the trigger's data-state,
            which keeps the message toolbar visible while the panel is open. */}
        <PopoverTrigger
          asChild
          onPointerEnter={() => preparePanel(true)}
          onFocus={() => preparePanel(true)}
          onPointerDown={() => preparePanel(true)}
        >
          <TooltipTrigger asChild>{children}</TooltipTrigger>
        </PopoverTrigger>
        {tooltipOpened && (
          <TooltipContent side={onRemove ? "bottom" : "top"}>{label}</TooltipContent>
        )}
      </Tooltip>
      {panelOpened && (
        <PopoverContent
          variant="reference"
          width="wide"
          align="start"
          collisionPadding={8}
          aria-label="Emoji"
          ref={content}
          onCloseAutoFocus={(event) => {
            const active = document.activeElement;
            if (active && active !== document.body && !content.current?.contains(active))
              event.preventDefault();
          }}
        >
          <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 max-w-full min-w-0 flex-col">
            <EmojiPanel
              onPick={(emoji) => {
                onSelect(emoji);
                setOpen(false);
              }}
            />
            {onRemove && (
              <div className="grid shrink-0 border-t p-1">
                <Button
                  type="button"
                  variant="destructive-ghost"
                  touchTarget="coarse"
                  onClick={() => {
                    onRemove();
                    setOpen(false);
                  }}
                >
                  Remove quick reaction
                </Button>
              </div>
            )}
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}

function EmojiPanel({ onPick: pick }: { onPick: (emoji: string) => void }) {
  const [query, setQuery] = useState("");
  const [browse] = useState(() => {
    const recent = recentEmojis();
    return recent.length
      ? [{ name: "Recent", emojis: recent }, ...emojiCategories]
      : emojiCategories;
  });
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<Emoji | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = query.trim().toLowerCase();
  const matches = search ? allEmojis.filter((item) => item.name.includes(search)) : [];
  const results = matches.length ? [{ name: "Results", emojis: matches }] : [];
  const groups = search ? results : browse;
  const offsets = groups.map((_, index) =>
    groups.slice(0, index).reduce((sum, group) => sum + group.emojis.length, 0),
  );
  const shown = preview ?? matches[0];
  const focusOption = (index: number) => {
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-emoji-option]");
    if (!buttons?.length) return;
    const next = Math.max(0, Math.min(index, buttons.length - 1));
    buttons[next]?.focus();
  };
  return (
    <>
      <div className="shrink-0 border-b p-2">
        <Input
          type="search"
          aria-label="Search emoji"
          placeholder="Search emoji"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setPreview(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              focusOption(0);
            }
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              pick(matches[0].emoji);
            }
          }}
        />
      </div>
      <div
        ref={list}
        className={`${search ? "max-h-72" : "h-72"} min-h-0 space-y-3 overflow-y-auto p-2`}
        onKeyDown={(event) => {
          const delta = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -columns,
            ArrowDown: columns,
          }[event.key];
          if (delta !== undefined) {
            event.preventDefault();
            focusOption(active + delta);
          }
        }}
      >
        {search && matches.length === 0 && (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            No emoji match “{query.trim()}”
          </p>
        )}
        {groups.map((category, groupIndex) => (
          <section key={category.name} aria-label={category.name} className="space-y-1">
            <div className="px-1">
              <Heading level={4} variant="label">
                {category.name}
              </Heading>
            </div>
            <div className="grid grid-cols-8 gap-0.5">
              {category.emojis.map((item, index) => (
                <Button
                  key={item.emoji}
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={item.name}
                  tabIndex={active === offsets[groupIndex]! + index ? 0 : -1}
                  data-emoji-option=""
                  onPointerEnter={() => setPreview(item)}
                  onFocus={() => {
                    setActive(offsets[groupIndex]! + index);
                    setPreview(item);
                  }}
                  onClick={() => pick(item.emoji)}
                >
                  <span className="text-lg leading-none">{item.emoji}</span>
                </Button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div aria-hidden="true" className="flex h-12 shrink-0 items-center gap-2 border-t px-3">
        {shown && (
          <>
            <span className="text-2xl leading-none">{shown.emoji}</span>
            <span className="truncate text-sm">{shown.name}</span>
          </>
        )}
      </div>
    </>
  );
}
