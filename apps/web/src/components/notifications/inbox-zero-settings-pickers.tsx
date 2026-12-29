import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { projectsQueryOptions } from "@/queries/tasks/options";

function SourcePicker({
  label,
  value,
  choices,
  loading,
  failed,
  error,
  onRetry,
  onChange,
}: {
  label: string;
  value: string;
  choices: { id: string; name: string; icon?: React.ReactNode }[];
  loading: boolean;
  failed: boolean;
  error?: string;
  onRetry: () => void;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const selected = choices.find((choice) => choice.id === value);
  let empty = "No matches.";
  if (loading) empty = `Loading ${label.toLowerCase()}s…`;
  else if (failed) empty = `Couldn’t load ${label.toLowerCase()}s.`;
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <SearchableSelect
        open={open}
        onOpenChange={setOpen}
        trigger={
          <Button
            id={id}
            type="button"
            variant="field"
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
          />
        }
        triggerContent={
          <span className="truncate">
            {selected?.name ??
              (value ? `Unavailable ${label.toLowerCase()}` : `Choose a ${label.toLowerCase()}`)}
          </span>
        }
        searchLabel={`Search ${label.toLowerCase()}s`}
        empty={empty}
        status={failed ? `Couldn’t load ${label.toLowerCase()}s.` : undefined}
        footer={
          failed ? (
            <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      >
        <CommandGroup>
          {choices.map((choice) => (
            <SearchableSelectItem
              key={choice.id}
              value={choice.id}
              keywords={[choice.name]}
              selected={choice.id === value}
              onSelect={() => {
                onChange(choice.id);
                setOpen(false);
              }}
            >
              {choice.icon}
              <span className="truncate">{choice.name}</span>
            </SearchableSelectItem>
          ))}
        </CommandGroup>
      </SearchableSelect>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

export function InboxProjectPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(projectsQueryOptions(organizationId));
  return (
    <SourcePicker
      label="Project"
      value={value ?? "all"}
      choices={[
        { id: "all", name: "All projects" },
        ...(query.data ?? []).map((project) => ({ id: project.entityId, name: project.name })),
      ]}
      loading={query.isPending}
      failed={query.isError}
      onRetry={() => void query.refetch()}
      onChange={(id) => onChange(id === "all" ? null : id)}
    />
  );
}

export function InboxChannelPicker({
  value,
  error,
  onChange,
}: {
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(conversationsQueryOptions(organizationId));
  return (
    <SourcePicker
      label="Channel"
      value={value}
      choices={(query.data ?? [])
        .filter(
          (conversation) =>
            conversation.kind === "channel" &&
            !conversation.archived &&
            conversation.organizations.some((org) => org.own && org.host),
        )
        .map((conversation) => ({
          id: conversation.id,
          name: conversationTextLabel(conversation),
          icon: <ConversationKindIcon kind={conversation.kind} private={conversation.private} />,
        }))}
      loading={query.isPending}
      failed={query.isError}
      error={error}
      onRetry={() => void query.refetch()}
      onChange={onChange}
    />
  );
}
