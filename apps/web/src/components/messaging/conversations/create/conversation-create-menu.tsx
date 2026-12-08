import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import type { PickerPerson } from "@substrate/contracts/people/picker";

import { useRef, useState, type ReactNode } from "react";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { useWorkspaceSearch } from "@/components/context/search/workspace-search-request";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { actorIdentity, actorLabel } from "@/lib/actors/identity";
import { notConnectedYet, type OwnAgentTarget } from "@/lib/agents/own-agent-targets";
import { Compass, MessageCircle, Plus, Users } from "lucide-react";

// Section tools stay small beside a label, but a finger needs a larger target.
const sectionActionClass = "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5";

type Choice =
  | { kind: "create"; conversation: StartableConversationKind }
  | { kind: "person"; person: PickerPerson }
  | { kind: "agent"; agent: OwnAgentTarget };

function SectionAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconAction label={label} size="icon-xs" className={sectionActionClass} onClick={onClick}>
      {children}
    </IconAction>
  );
}

export function ChannelCreateActions({
  onCreate,
}: {
  onCreate: (kind: StartableConversationKind) => void;
}) {
  const { openSearch } = useWorkspaceSearch();
  return (
    <span className="flex items-center gap-0.5">
      <SectionAction label="Browse channels" onClick={() => openSearch("channel")}>
        <Compass />
      </SectionAction>
      <SectionAction label="New channel" onClick={() => onCreate("channel")}>
        <Plus />
      </SectionAction>
    </span>
  );
}

/** The owner's agents or external assistants in the menu, as their own group when any match. */
function AgentGroup({
  heading,
  agents,
  onChoose,
}: {
  heading: string;
  agents: OwnAgentTarget[];
  onChoose: (choice: Choice) => void;
}) {
  if (!agents.length) return null;
  return (
    <CommandGroup heading={heading}>
      {agents.map((agent) => {
        const actor = actorIdentity({ ...agent, type: "agent" });
        return (
          <CommandItem
            key={agent.id}
            value={`agent-${agent.id}`}
            aria-label={actorLabel(actor)}
            onSelect={() => onChoose({ kind: "agent", agent })}
          >
            <ActorAvatar actor={actor} />
            <span className="truncate font-medium">{agent.name}</span>
            {agent.provider && <ProviderMark provider={agent.provider} size="xs" />}
            {!agent.connected && (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {notConnectedYet}
              </span>
            )}
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}

export function DirectMessageCreateMenu({
  people = [],
  agents = [],
  onCreate,
  onMessagePerson,
  onMessageAgent,
  onOpenChange,
  loading = false,
}: {
  loading?: boolean;
  people?: PickerPerson[];
  agents?: OwnAgentTarget[];
  onCreate: (kind: StartableConversationKind) => void;
  onMessagePerson?: (person: PickerPerson) => void;
  onMessageAgent?: (agent: OwnAgentTarget) => void;
  /** Lets the owner load `people` and `agents` only while the menu is open. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = useRef<Choice | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = query.trim().toLowerCase();
  const matches = onMessagePerson
    ? people.filter(
        (person) =>
          !search ||
          person.name.toLowerCase().includes(search) ||
          person.email.toLowerCase().includes(search),
      )
    : [];
  const agentMatches = onMessageAgent
    ? agents.filter((agent) => !search || agent.name.toLowerCase().includes(search))
    : [];
  const ownAgents = agentMatches.filter((agent) => agent.kind === "agent");
  const assistants = agentMatches.filter((agent) => agent.kind === "assistant");
  const names = new Map<string, number>();
  for (const person of people) {
    const key = person.name.toLowerCase();
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  const showEmail = (person: PickerPerson) =>
    (names.get(person.name.toLowerCase()) ?? 0) > 1 ||
    (!!search && !person.name.toLowerCase().includes(search));
  let emptyText = search ? "No one here matches." : "No one else is in this workspace yet.";
  if (loading) emptyText = "Loading people…";
  const choose = (choice: Choice) => {
    chosen.current = choice;
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
        if (next) setQuery("");
      }}
    >
      <ActionTooltip label="New message">
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            size="icon-xs"
            variant="ghost"
            className={sectionActionClass}
            aria-label="New message"
          >
            <Plus />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        align="start"
        variant="reference"
        collisionPadding={16}
        className="w-80"
        onCloseAutoFocus={(event) => {
          const choice = chosen.current;
          chosen.current = null;
          if (choice?.kind === "create") {
            event.preventDefault();
            trigger.current?.focus();
            onCreate(choice.conversation);
          } else if (choice?.kind === "person") onMessagePerson?.(choice.person);
          else if (choice?.kind === "agent") onMessageAgent?.(choice.agent);
        }}
      >
        <Command shouldFilter={false} loop>
          <div className="border-b p-2">
            <CommandInput
              aria-label="Search people"
              placeholder="Message someone"
              value={query}
              onValueChange={setQuery}
            />
          </div>
          <CommandList aria-label="New message" className="max-h-80">
            {/* The groups scroll on their own, capped below the list's height, so the actions
                under them always show in full. */}
            <div className="max-h-56 scroll-py-1 overflow-y-auto overscroll-contain">
              {(matches.length > 0 || !agentMatches.length) && (
                <CommandGroup heading="People">
                  {matches.map((person) => (
                    <CommandItem
                      key={person.id}
                      value={`person-${person.id}`}
                      onSelect={() => choose({ kind: "person", person })}
                    >
                      <ActorAvatar actor={actorIdentity(person)} />
                      <span className="truncate font-medium">{person.name}</span>
                      {showEmail(person) && (
                        <span className="min-w-0 truncate text-muted-foreground">
                          {person.email}
                        </span>
                      )}
                    </CommandItem>
                  ))}
                  {!matches.length && (
                    <p className="px-2 py-2 text-center text-sm text-muted-foreground">
                      {emptyText}
                    </p>
                  )}
                </CommandGroup>
              )}
              <AgentGroup heading="Your agents" agents={ownAgents} onChoose={choose} />
              <AgentGroup heading="External assistants" agents={assistants} onChoose={choose} />
            </div>
            <div className="border-t">
              <CommandGroup>
                <CommandItem
                  value="new-direct-message"
                  onSelect={() => choose({ kind: "create", conversation: "dm" })}
                >
                  <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
                    <MessageCircle aria-hidden="true" />
                  </span>
                  <span className="truncate">New direct message</span>
                </CommandItem>
                <CommandItem
                  value="new-group-message"
                  onSelect={() => choose({ kind: "create", conversation: "group" })}
                >
                  <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
                    <Users aria-hidden="true" />
                  </span>
                  <span className="truncate">New group message</span>
                </CommandItem>
              </CommandGroup>
            </div>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
