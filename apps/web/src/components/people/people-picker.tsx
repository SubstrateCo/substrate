import {
  matchPeople,
  normalizeRecipient,
  type PickedRecipient,
  type PickerAgent,
  type PickerPerson,
} from "@substrate/contracts/people/picker";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { ActorAvatar, ActorKindSuffix } from "@/components/people/actor-avatar";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { Pressable } from "@/components/ui/pressable";
import { actorKindLabel, actorLabel, type ActorIdentity } from "@/lib/actors/identity";
import { notConnectedYet } from "@/lib/agents/own-agent-targets";
import { byName } from "@/lib/people/people-list";
import {
  addTypedRecipients,
  isEmailAddress,
  limitMessage,
  pickedNotConnected,
  recipientActor,
  recipientFor,
  recipientKey,
} from "@/lib/people/people-picker";
import { cn } from "cn";
import { Mail, X } from "lucide-react";

const separators = new Set([",", ";", " "]);

function suggestionsFor(
  query: string,
  people: readonly PickerPerson[],
  agents: readonly PickerAgent[],
  selected: readonly PickedRecipient[],
  allowEmail: boolean,
): PickedRecipient[] {
  const needle = normalizeRecipient(query);
  const options: PickedRecipient[] = [
    ...matchPeople(people, query, selected)
      .toSorted(byName)
      .map((person) => ({ email: person.email.toLowerCase(), person })),
    ...agents
      .filter(
        (agent) =>
          agent.name.toLowerCase().includes(needle) &&
          !selected.some((entry) => entry.agent?.id === agent.id),
      )
      .toSorted(byName)
      .map((agent) => ({ agent })),
  ];
  const typed = recipientFor(query, people, allowEmail);
  if (typed && !typed.person && !selected.some((entry) => entry.email === typed.email)) {
    return [...options, typed];
  }
  return options;
}

function useSuggestionList(count: number, enabled: boolean) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const expanded = open && enabled;
  const activeIndex = Math.min(active, count - 1);
  const optionId = (index: number) => `${listId}-${index}`;
  const move = (step: number) => {
    let next = (activeIndex + step + count) % count;
    if (!expanded) next = step > 0 ? 0 : count - 1;
    flushSync(() => {
      setOpen(true);
      setActive(next);
    });
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    if (!expanded) return;
    const closeSuggestions = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || document.activeElement !== input.current) return;
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", closeSuggestions, true);
    return () => window.removeEventListener("keydown", closeSuggestions, true);
  }, [expanded]);
  return { listId, input, expanded, activeIndex, optionId, move, setOpen, setActive };
}

export function PeoplePicker({
  id,
  people,
  agents = [],
  value,
  onValueChange,
  onPendingTextChange,
  allowEmail = true,
  max,
  limitText,
  placeholder,
  disabled = false,
  invalid,
  describedBy,
  onBlur,
}: {
  id: string;
  people: readonly PickerPerson[];
  agents?: readonly PickerAgent[];
  value: readonly PickedRecipient[];
  onValueChange: (value: PickedRecipient[]) => void;
  onPendingTextChange: (text: string) => void;
  allowEmail?: boolean;
  max?: number;
  limitText?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid: boolean;
  describedBy?: string;
  onBlur?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [overflowing, setOverflowing] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const options = suggestionsFor(query, people, agents, value, allowEmail);
  const atLimit = (count: number) => max !== undefined && count >= max;
  const full = atLimit(value.length);
  const hasSuggestions = options.length > 0 || !!query.trim();
  const { listId, input, expanded, activeIndex, optionId, move, setOpen, setActive } =
    useSuggestionList(options.length, !full && !disabled && hasSuggestions);
  const current = expanded ? options[activeIndex] : undefined;
  const focusAfterRender = useFocusAfterRender();
  const focusInput = () => focusAfterRender(() => input.current);
  const focusLastChip = () =>
    focusAfterRender(() => anchor.current?.querySelector<HTMLElement>("button:last-of-type"));
  const noticeId = `${listId}-limit`;
  const notice = overflowing && !invalid ? (limitText ?? limitMessage(max ?? 1)) : undefined;
  const description =
    [describedBy, notice ? noticeId : undefined].filter(Boolean).join(" ") || undefined;
  const setText = (text: string, overflow = false) => {
    setQuery(text);
    setOverflowing(overflow);
    onPendingTextChange(text);
  };
  const choose = (recipient: PickedRecipient, keepOpen: boolean) => {
    if (atLimit(value.length + 1)) focusLastChip();
    onValueChange([...value, recipient]);
    setText("");
    setActive(0);
    setOpen(keepOpen);
  };
  const addTyped = (text: string, refocus = false) => {
    const result = addTypedRecipients(value, text, people, { allowEmail, max });
    if (result.value.length !== value.length) {
      if (refocus && atLimit(result.value.length)) {
        if (result.rest) focusInput();
        else focusLastChip();
      }
      onValueChange(result.value);
    }
    setText(result.rest, result.overflow);
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && options.length && !full) {
      event.preventDefault();
      move(step);
    } else if (event.key === "Enter" && (current || query.trim())) {
      event.preventDefault();
      if (current) choose(current, event.shiftKey);
    } else if (event.key === "Backspace" && !query && value.length) {
      event.preventDefault();
      onValueChange(value.slice(0, -1));
    } else if (separators.has(event.key) && isEmailAddress(query)) {
      event.preventDefault();
      addTyped(query, true);
    }
  };

  useEffect(() => {
    if (value.length && anchor.current) anchor.current.scrollTop = anchor.current.scrollHeight;
  }, [anchor, value.length]);

  return (
    <div className="grid min-w-0 gap-1">
      <div
        data-slot="people-picker"
        data-disabled={disabled || undefined}
        aria-invalid={invalid || undefined}
        className="flex max-h-24 min-h-8 w-full flex-col rounded-lg border border-input bg-transparent transition duration-150 ease-out focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 aria-invalid:border-destructive focus-within:aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive data-disabled:pointer-events-none data-disabled:opacity-50"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget || event.target === anchor.current) {
            event.preventDefault();
            input.current?.focus();
          }
        }}
      >
        <div
          ref={anchor}
          className="flex min-h-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto overscroll-contain px-1 py-0.5"
        >
          {value.map((recipient) => {
            const key = recipientKey(recipient);
            return (
              <RecipientChip
                key={key}
                recipient={recipient}
                disabled={disabled}
                onRemove={() => {
                  focusInput();
                  onValueChange(value.filter((entry) => recipientKey(entry) !== key));
                }}
              />
            );
          })}
          {(!full || query !== "") && (
            // oxlint-disable-next-line design/no-native-element -- The typing area of a token field: the people-picker container draws the field border and focus ring, so the Input chrome would double them.
            <input
              ref={input}
              id={id}
              type="text"
              role="combobox"
              value={query}
              disabled={disabled}
              placeholder={value.length ? undefined : placeholder}
              autoComplete="off"
              spellCheck={false}
              aria-autocomplete="list"
              aria-expanded={expanded}
              aria-controls={current ? listId : undefined}
              aria-activedescendant={current ? optionId(activeIndex) : undefined}
              aria-invalid={invalid || undefined}
              aria-describedby={description}
              className="h-6 min-w-0 flex-1 basis-32 bg-transparent px-1.5 text-base outline-none placeholder:text-muted-foreground md:text-sm"
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
                setOpen(event.target.value.trim() !== "");
              }}
              onBlur={() => {
                if (query.trim()) addTyped(query);
                else setOpen(false);
                onBlur?.();
              }}
              onKeyDown={onKeyDown}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text");
                if (!/[,;\s]/.test(text.trim())) return;
                event.preventDefault();
                addTyped(`${query} ${text}`, true);
              }}
            />
          )}
        </div>
      </div>
      {notice && <FieldError id={noticeId}>{notice}</FieldError>}
      {expanded &&
        (options.length ? (
          <div
            id={listId}
            role="listbox"
            aria-label="Suggested people"
            className="grid max-h-64 gap-0.5 overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1"
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => {
              const actor = recipientActor(option);
              return (
                <div
                  key={recipientKey(option)}
                  id={optionId(index)}
                  role="option"
                  aria-label={actor?.kind === "agent" ? actorLabel(actor) : undefined}
                  aria-selected={index === activeIndex}
                  className="flex min-h-11 min-w-0 cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm select-none aria-selected:bg-row-hover"
                  onPointerMove={() => setActive(index)}
                  onClick={(event) => choose(option, event.shiftKey)}
                >
                  <RecipientOption recipient={option} actor={actor} />
                </div>
              );
            })}
          </div>
        ) : (
          <FieldDescription role="status">
            {allowEmail
              ? "No one here matches. Type a full email address to invite someone."
              : "No one here matches."}
          </FieldDescription>
        ))}
    </div>
  );
}

function RecipientOption({
  recipient,
  actor,
}: {
  recipient: PickedRecipient;
  actor: ActorIdentity | null;
}) {
  if (actor)
    return (
      <>
        <ActorAvatar actor={actor} />
        <span className="grid min-w-0 flex-1">
          <span className="truncate font-medium">{actor.name}</span>
          {actor.kind === "agent" && actor.provider ? (
            // The option's accessible name already says "Grok Bot assistant"; the mark is visual.
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <ProviderMark provider={actor.provider} size="xs" />
              <span className="truncate">
                Your assistant
                {recipient.agent && pickedNotConnected(recipient.agent) && ` · ${notConnectedYet}`}
              </span>
            </span>
          ) : (
            <span className="truncate text-xs text-muted-foreground">
              {recipient.person ? recipient.email : "Your agent"}
            </span>
          )}
        </span>
      </>
    );
  return (
    <>
      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Mail aria-hidden="true" className="size-3.5" />
      </span>
      <span className="truncate">
        Invite <span className="font-medium">{recipient.email}</span>
      </span>
    </>
  );
}

function RecipientChip({
  recipient,
  disabled,
  onRemove,
}: {
  recipient: PickedRecipient;
  disabled: boolean;
  onRemove: () => void;
}) {
  const actor = recipientActor(recipient);
  const label = actor?.name ?? recipient.email;
  return (
    <span
      title={
        actor?.kind === "agent"
          ? actorKindLabel(actor)
          : (recipient.person?.email ?? "Gets an email invitation")
      }
      className="inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-muted pr-0.5 pl-0.5 text-sm"
    >
      {actor ? (
        <ActorAvatar actor={actor} size="xs" />
      ) : (
        <Mail aria-hidden="true" className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate">
        {label}
        <ActorKindSuffix actor={actor} />
      </span>
      <span
        className={cn(
          "grid size-5 shrink-0 rounded-sm text-muted-foreground",
          disabled ? "pointer-events-none" : "hover:bg-row-highlight hover:text-foreground",
        )}
      >
        <Pressable
          focus="inset"
          disabled={disabled}
          aria-label={`Remove ${label}`}
          onClick={onRemove}
        >
          <span className="flex size-full items-center justify-center rounded-sm">
            <X aria-hidden="true" className="size-3" />
          </span>
        </Pressable>
      </span>
    </span>
  );
}
