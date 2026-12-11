import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
  ComboboxStatus,
  ComboboxTrigger,
} from "@/components/ui/combobox";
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
  return (
    <Field>
      <FieldLabel htmlFor={id}>Main discussion</FieldLabel>
      <Combobox
        items={choices}
        value={value}
        onValueChange={onChange}
        filter={null}
        open={open}
        onOpenChange={setOpen}
        disabled={disabled}
        inputValue={query}
        onInputValueChange={setQuery}
        itemToStringLabel={(item: MessageChoice) => item.title}
        isItemEqualToValue={(item: MessageChoice, selected: MessageChoice) =>
          item.id === selected.id
        }
      >
        <ComboboxTrigger render={<Button id={id} type="button" variant="field" role="combobox" />}>
          <span className="truncate">{value?.title ?? "Separate task discussion"}</span>
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxSearch
            aria-label="Search channel messages"
            placeholder="Search channel messages or threads"
          />
          <ComboboxEmpty>No matching channel messages.</ComboboxEmpty>
          <ComboboxList>
            {(item: MessageChoice) => (
              <ComboboxItem key={item.id} value={item}>
                <span className="min-w-0">
                  <span className="block truncate">{item.title}</span>
                  <span className="text-xs text-muted-foreground">{item.conversationName}</span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
          <ComboboxStatus>
            {(search.pending || results.isFetching) && "Searching messages…"}
            {results.error && "Couldn’t search messages."}
          </ComboboxStatus>
          <Button
            variant="property"
            size="sm"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            Use a separate task discussion
          </Button>
        </ComboboxContent>
      </Combobox>
      <FieldDescription>
        Choose a channel message to keep discussion in its original thread. This cannot change after
        creation. Channel access still applies; replies go to the channel thread’s audience.
      </FieldDescription>
    </Field>
  );
}
