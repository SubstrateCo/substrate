import type { StartableConversationKind } from "@substrate/contracts/messaging/input";
import { matchPeople, type PickerPerson } from "@substrate/contracts/people/picker";

import { useRef, useState } from "react";

import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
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
import { cn } from "cn";
import { Hash, MessageCircle, Plus, Users } from "lucide-react";

type Choice =
  | { kind: "channel" }
  | { kind: "create"; conversation: StartableConversationKind }
  | { kind: "person"; person: PickerPerson }
  | { kind: "agent"; agent: OwnAgentTarget };

export function DirectMessageCreateMenu({
  people = [],
  agents = [],
  onCreate,
  onNewChannel,
  onMessagePerson,
  onMessageAgent,
  onOpenChange,
  loading = false,
}: {
  loading?: boolean;
  people?: PickerPerson[];
  agents?: OwnAgentTarget[];
  onCreate: (kind: StartableConversationKind) => void;
  onNewChannel?: () => void;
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
  const matches = onMessagePerson ? matchPeople(people, search, []) : [];
  const agentMatches = onMessageAgent
    ? agents.filter((agent) => !search || agent.name.toLowerCase().includes(search))
    : [];
  const groups = Object.groupBy(agentMatches, (agent) => agent.kind);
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
            size={onNewChannel ? "icon-sm" : "icon-xs"}
            touchTarget={onNewChannel ? undefined : "coarse-square"}
            variant="ghost"
            aria-label="New message"
          >
            <Plus aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        align={onNewChannel ? "end" : "start"}
        variant="reference"
        collisionPadding={16}
        width="wide"
        onCloseAutoFocus={(event) => {
          const choice = chosen.current;
          chosen.current = null;
          if (choice?.kind === "channel") {
            event.preventDefault();
            trigger.current?.focus();
            onNewChannel?.();
          } else if (choice?.kind === "create") {
            event.preventDefault();
            trigger.current?.focus();
            onCreate(choice.conversation);
          } else if (choice?.kind === "person") onMessagePerson?.(choice.person);
          else if (choice?.kind === "agent") onMessageAgent?.(choice.agent);
        }}
      >
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            onNewChannel && "max-h-(--radix-popover-content-available-height)",
          )}
        >
          <Command
            shouldFilter={false}
            loop
            viewport="expanded"
            itemSize={onNewChannel ? "touch" : "default"}
          >
            <div className="border-b p-2">
              <CommandInput
                aria-label="Search people"
                placeholder="Message someone"
                value={query}
                onValueChange={setQuery}
              />
            </div>
            <CommandList aria-label="New message">
              {onNewChannel && !search && (
                <CommandGroup>
                  <CommandItem
                    value="new-group"
                    onSelect={() => choose({ kind: "create", conversation: "group" })}
                  >
                    <Users />
                    New group message
                  </CommandItem>
                  <CommandItem value="new-channel" onSelect={() => choose({ kind: "channel" })}>
                    <Hash />
                    New channel or section
                  </CommandItem>
                </CommandGroup>
              )}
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
              {(["agent", "assistant"] as const).map(
                (kind) =>
                  groups[kind] && (
                    <CommandGroup
                      key={kind}
                      heading={kind === "agent" ? "Your agents" : "External assistants"}
                    >
                      {groups[kind].map((agent) => {
                        const actor = actorIdentity({ ...agent, type: "agent" });
                        return (
                          <CommandItem
                            key={agent.id}
                            value={`agent-${agent.id}`}
                            aria-label={actorLabel(actor)}
                            onSelect={() => choose({ kind: "agent", agent })}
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
                  ),
              )}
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
                  {!onNewChannel && (
                    <CommandItem
                      value="new-group-message"
                      onSelect={() => choose({ kind: "create", conversation: "group" })}
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
                        <Users aria-hidden="true" />
                      </span>
                      <span className="truncate">New group message</span>
                    </CommandItem>
                  )}
                </CommandGroup>
              </div>
            </CommandList>
          </Command>
        </div>
      </PopoverContent>
    </Popover>
  );
}
