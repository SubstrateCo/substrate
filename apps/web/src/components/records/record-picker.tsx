import type { ContextEntityType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import { useQueries } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";

import { entityKinds } from "@/components/context/entity-kinds";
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
  const search = useSearchDebounce(query, JSON.stringify([organizationId, kinds]));
  const queries =
    open && apps.ready && kinds.length > 0 && !search.pending
      ? [
          searchOptions({
            organizationId,
            query: search.query,
            kinds,
            limit: 30,
            editable: props.editable,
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
  const options: RecordChoice[] = (search.pending ? [] : (state.data ?? [])).flatMap((hit) => {
    const kind = kinds.find((candidate) => candidate === hit.kind);
    return kind && !props.excludeIds?.includes(hit.id)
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
  const content = (
    <>
      <ComboboxTrigger render={<Button id={id} type="button" variant="field" role="combobox" />}>
        <span className="truncate">{chosen}</span>
      </ComboboxTrigger>
      <ComboboxContent>
        {props.children}
        <ComboboxSearch aria-label={`Search ${noun}`} placeholder={`Search ${noun}`} />
        <ComboboxEmpty>No matching records.</ComboboxEmpty>
        <ComboboxList>
          {(option: RecordChoice) => {
            const Icon = entityKinds[option.kind].icon;
            return (
              <ComboboxItem key={option.id} value={option}>
                <Icon aria-hidden="true" />
                <span className="truncate">{option.title}</span>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
        <ComboboxStatus>
          {loading && <Spinner className="size-3.5" aria-label={`Searching ${noun}`} />}
          {!loading && state.error && "Couldn’t search records."}
          {!loading &&
            !state.error &&
            options.length === 30 &&
            "First matches. Refine your search."}
        </ComboboxStatus>
        <Button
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
      </ComboboxContent>
    </>
  );
  const common = {
    items: options,
    itemToStringLabel: (option: RecordChoice) => option.title,
    isItemEqualToValue: (item: RecordChoice, picked: RecordChoice) => item.id === picked.id,
    filter: null,
    open,
    onOpenChange: setOpen,
    inputValue: query,
    onInputValueChange: setQuery,
    disabled: props.disabled || unavailable,
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      {props.multiple ? (
        <Combobox {...common} multiple value={props.value} onValueChange={props.onChange}>
          {content}
        </Combobox>
      ) : (
        <Combobox
          {...common}
          value={
            options.find((option) => option.id === props.value) ??
            (selected?.id === props.value ? selected : null)
          }
          onValueChange={(next) => {
            setSelected(next);
            props.onChange(next?.id ?? "", next?.title ?? "");
          }}
        >
          {content}
        </Combobox>
      )}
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
