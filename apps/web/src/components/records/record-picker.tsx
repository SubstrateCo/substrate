import type { ContextEntityType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import { useQueries } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";

import { SearchableSelect, SearchableSelectItem } from "@/components/forms/searchable-select";
import { entityKinds } from "@/components/records/entity-kinds";
import { Button } from "@/components/ui/button";
import { CommandGroup } from "@/components/ui/command";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { resourceState } from "@/lib/resource-state";
import { searchOptions } from "@/queries/context/search";

export type RecordChoice = {
  id: string;
  kind: ContextEntityType;
  title: string;
  location: string | null;
};
type Selection =
  | {
      multiple?: false;
      value: string;
      initialLabel?: string;
      onChange: (id: string, label: string) => void;
    }
  | { multiple: true; value: RecordChoice[]; onChange: (records: RecordChoice[]) => void };

export function RecordPicker(
  props: Selection & {
    kinds: readonly ContextEntityType[];
    label: string;
    excludeIds?: readonly string[];
    accessRootId?: string;
    disabled?: boolean;
    editable?: boolean;
    children?: ReactNode;
  },
) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<RecordChoice | null>(null);
  const kinds = props.kinds.filter((kind) => apps.entityEnabled(kind));
  const noun = kinds.length === 1 ? recordTypes[kinds[0]!].plural.toLowerCase() : "records";
  const search = useSearchDebounce(query, [organizationId, ...kinds]);
  const queries =
    open && apps.ready && kinds.length > 0 && !search.pending
      ? [
          searchOptions({
            organizationId,
            query: search.query,
            kinds,
            limit: 30,
            editable: props.editable,
            accessRootId: props.accessRootId,
          }),
        ]
      : [];
  const results = useQueries({ queries }).at(0);
  const state = resourceState(results ?? { data: undefined });
  const unavailable = state.status === "unavailable";
  // The picker is disabled once search access is lost, so drop a selection the person can no
  // longer change. Runs once when access fails, not on every render.
  const clearUnavailable = useEffectEvent(() => {
    if (props.multiple) {
      if (props.value.length) props.onChange([]);
    } else if (props.value) props.onChange("", "");
  });
  useEffect(() => {
    if (unavailable) clearUnavailable();
  }, [unavailable]);
  const hits = search.pending ? [] : (state.data ?? []);
  const excluded = hits.length && props.excludeIds?.length ? new Set(props.excludeIds) : null;
  const options: RecordChoice[] = hits.flatMap((hit) => {
    const kind = kinds.find((candidate) => candidate === hit.kind);
    return kind && !excluded?.has(hit.id)
      ? [{ id: hit.id, kind, title: hit.title, location: hit.location ?? null }]
      : [];
  });
  const loading = search.pending || !!results?.isFetching;
  let chosen = "None";
  if (props.multiple)
    chosen = props.value.length ? `${props.value.length} selected` : "Choose records";
  else if (props.value) {
    chosen =
      options.find((option) => option.id === props.value)?.title ??
      props.initialLabel ??
      "Selected record";
    if (selected?.id === props.value) chosen = selected.title;
  }
  if (unavailable) chosen = "Unavailable";
  const isSelected = (option: RecordChoice) =>
    props.multiple ? props.value.some((item) => item.id === option.id) : props.value === option.id;
  const selectOption = (option: RecordChoice) => {
    if (props.multiple) {
      const exists = props.value.some((item) => item.id === option.id);
      props.onChange(
        exists ? props.value.filter((item) => item.id !== option.id) : [...props.value, option],
      );
      return;
    }
    setSelected(option);
    props.onChange(option.id, option.title);
    setOpen(false);
  };
  let status: ReactNode = null;
  if (loading) status = <Spinner aria-label={`Searching ${noun}`} />;
  else if (state.error) status = "Couldn’t search records.";
  else if (state.data?.length === 30) status = "First matches. Refine your search.";
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <SearchableSelect
        open={open}
        onOpenChange={setOpen}
        disabled={props.disabled || unavailable}
        trigger={<Button id={id} type="button" variant="field" role="combobox" />}
        triggerContent={<span className="truncate">{chosen}</span>}
        header={props.children}
        searchLabel={`Search ${noun}`}
        shouldFilter={false}
        query={query}
        onQueryChange={setQuery}
        empty="No matching records."
        status={status}
        footer={
          <Button
            type="button"
            variant="property"
            size="sm"
            disabled={props.disabled || unavailable}
            onClick={() => {
              if (props.multiple) props.onChange([]);
              else props.onChange("", "");
              setSelected(null);
              setOpen(false);
            }}
          >
            Clear selection
          </Button>
        }
      >
        {options.length > 0 && (
          <CommandGroup>
            {options.map((option) => {
              const Icon = entityKinds[option.kind].icon;
              return (
                <SearchableSelectItem
                  key={option.id}
                  value={option.id}
                  selected={isSelected(option)}
                  onSelect={() => selectOption(option)}
                >
                  <Icon aria-hidden="true" />
                  <span className="truncate">{option.title}</span>
                </SearchableSelectItem>
              );
            })}
          </CommandGroup>
        )}
      </SearchableSelect>
      {props.multiple && !unavailable && props.value.length > 0 && (
        <div aria-label="Selected records" className="flex flex-wrap gap-1">
          {props.value.map((record) => (
            <Button
              key={record.id}
              type="button"
              variant="accent"
              size="sm-wrap"
              disabled={props.disabled}
              aria-label={`Remove ${record.title} from selection`}
              onClick={() => props.onChange(props.value.filter((item) => item.id !== record.id))}
            >
              {record.title}
              <span aria-hidden="true">×</span>
            </Button>
          ))}
        </div>
      )}
    </Field>
  );
}
