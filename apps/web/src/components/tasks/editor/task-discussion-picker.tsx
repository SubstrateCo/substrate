import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { searchOptions } from "@/queries/context/search";

type MessageChoice = { id: string; title: string; conversationName?: string };

export function TaskDiscussionPicker({
  value,
  onChange,
  disabled,
}: {
  value: MessageChoice | null;
  onChange: (choice: MessageChoice | null) => void;
  disabled: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useSearchDebounce(query, organizationId);
  const results = useQuery({
    ...searchOptions({ organizationId, query: search.query, kinds: ["message"], limit: 30 }),
    enabled: open && !search.pending,
  });
  const choices = (search.pending ? [] : (results.data ?? []))
    .filter((hit) => hit.conversationKind === "channel")
    .map(({ id, title, conversationName }) => ({ id, title, conversationName }));
  let status: string | null = null;
  if (search.pending || results.isFetching) status = "Searching messages…";
  else if (results.error) status = "Couldn’t search messages.";
  return (
    <Field>
      <FieldLabel htmlFor={id}>Main discussion</FieldLabel>
      <SearchableSelect
        open={open}
        onOpenChange={setOpen}
        disabled={disabled}
        trigger={<Button id={id} type="button" variant="field" role="combobox" />}
        triggerContent={
          <span className="truncate">{value?.title ?? "Separate task discussion"}</span>
        }
        searchLabel="Search channel messages"
        searchPlaceholder="Search channel messages or threads"
        shouldFilter={false}
        query={query}
        onQueryChange={setQuery}
        empty="No matching channel messages."
        status={status}
        footer={
          <Button
            type="button"
            variant="property"
            size="sm"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            Use a separate task discussion
          </Button>
        }
      >
        {choices.length > 0 && (
          <CommandGroup>
            {choices.map((item) => (
              <SearchableSelectItem
                key={item.id}
                value={item.id}
                selected={value?.id === item.id}
                onSelect={() => {
                  onChange(item);
                  setOpen(false);
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate">{item.title}</span>
                  <span className="text-xs text-muted-foreground">{item.conversationName}</span>
                </span>
              </SearchableSelectItem>
            ))}
          </CommandGroup>
        )}
      </SearchableSelect>
      <FieldDescription>
        Choose a channel message to keep discussion in its original thread. This cannot change after
        creation. Channel access still applies; replies go to the channel thread’s audience.
      </FieldDescription>
    </Field>
  );
}
