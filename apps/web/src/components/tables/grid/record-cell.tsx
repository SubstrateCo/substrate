import { contextSearchKinds } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";
import type {
  RecordReference,
  ReferenceableType,
  TableColumn,
} from "@substrate/contracts/tables/input";
import { isReferenceableType } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useState } from "react";

import { referenceLabel } from "./cell-value";
import { ExactTablePicker } from "./exact-table-picker";
import { Tag } from "@/components/feedback/badges/tag";
import { ErrorState } from "@/components/feedback/states/error-state";
import { entityKinds } from "@/components/records/entity-kinds";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useSearchDebounce } from "@/hooks/timing/use-search-debounce";
import { recordLink } from "@/lib/navigation/record-links";
import { searchOptions } from "@/queries/context/search";
import { Lock, UserRound, X } from "lucide-react";

type RecordColumn = Extract<TableColumn, { type: "record" }>;

function ReferenceIcon({ reference }: { reference: RecordReference }) {
  let Icon = UserRound;
  if (reference.title === null) Icon = Lock;
  else if (reference.entityType !== "actor") Icon = entityKinds[reference.entityType].icon;
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
}

/** Preview the first record in the grid. Row details show all references as links where allowed. */
export function RecordTags({
  references,
  linked = false,
}: {
  references: RecordReference[];
  linked?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  if (!references.length) return <span>Not set</span>;
  return (
    <span className={linked ? "flex min-w-0 flex-wrap gap-1" : "flex min-w-0 items-center gap-1"}>
      {(linked ? references : references.slice(0, 1)).map((reference) => (
        <Tooltip key={reference.entityId}>
          <TooltipTrigger asChild>
            <span className="inline-flex min-w-0">
              <Tag icon={<ReferenceIcon reference={reference} />}>
                {linked && reference.title !== null && reference.entityType !== "actor" ? (
                  <Link
                    {...recordLink(organizationId, {
                      entityType: reference.entityType,
                      entityId: reference.entityId,
                    })}
                    className="truncate underline-offset-4 hover:underline"
                  >
                    {reference.title}
                  </Link>
                ) : (
                  <span className="truncate">{referenceLabel(reference)}</span>
                )}
              </Tag>
            </span>
          </TooltipTrigger>
          {reference.title !== null && reference.note && (
            <TooltipContent>{reference.note}</TooltipContent>
          )}
        </Tooltip>
      ))}
      {!linked && references.length > 1 && (
        <span className="shrink-0 text-xs text-muted-foreground">+{references.length - 1}</span>
      )}
    </span>
  );
}

const searchable = (type: ReferenceableType) => contextSearchKinds.some((kind) => kind === type);

/**
 * Chooses the records of a record cell. Search covers the column's types whose apps are on.
 * `current` holds the references the cell had, so chosen IDs keep their labels.
 */
export function RecordPicker({
  column,
  ...props
}: {
  column: RecordColumn;
  value: string[];
  current: RecordReference[];
  onChange: (value: string[]) => void;
}) {
  return column.targetTableId ? (
    <ExactTablePicker
      key={column.targetTableId}
      column={column}
      tableId={column.targetTableId}
      {...props}
    />
  ) : (
    <WorkspaceRecordPicker column={column} {...props} />
  );
}

function WorkspaceRecordPicker({
  column,
  value,
  current,
  onChange,
}: {
  column: RecordColumn;
  value: string[];
  current: RecordReference[];
  onChange: (value: string[]) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const { entityEnabled, ready } = useOrganizationApps();
  const kinds = useMemo(
    () =>
      column.types
        .filter(isReferenceableType)
        .filter((type) => entityEnabled(type) && searchable(type)),
    [column.types, entityEnabled],
  );
  const [selectedKind, setKind] = useState(() => kinds.at(0));
  const kind = kinds.find((item) => item === selectedKind) ?? kinds.at(0);
  const [query, setQuery] = useState("");
  const [known, setKnown] = useState(
    () => new Map(current.map((reference) => [reference.entityId, reference])),
  );
  const search = useSearchDebounce(query, [organizationId, kind]);
  const results = useQuery({
    ...searchOptions({ organizationId, query: search.query, kind, limit: 20 }),
    enabled: ready && !search.pending && kind !== undefined,
  });
  const chosen = value.flatMap((id) => {
    const reference = known.get(id);
    return reference ? [reference] : [];
  });
  const choose = (reference: RecordReference) => {
    setKnown(new Map(known).set(reference.entityId, reference));
    if (value.includes(reference.entityId)) return;
    onChange(column.multiple ? [...value, reference.entityId] : [reference.entityId]);
  };
  return (
    <div className="grid gap-3">
      <Label>{column.name}</Label>
      {chosen.length > 0 ? (
        <ul aria-label={`Chosen ${column.name}`} className="flex flex-wrap gap-1">
          {chosen.map((reference) => (
            <li key={reference.entityId}>
              <Tag icon={<ReferenceIcon reference={reference} />}>
                <span className="truncate">{referenceLabel(reference)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Remove ${referenceLabel(reference)}`}
                  onClick={() => onChange(value.filter((id) => id !== reference.entityId))}
                >
                  <X aria-hidden="true" />
                </Button>
              </Tag>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No records chosen.</p>
      )}
      {kind === undefined ? (
        <p className="text-sm text-muted-foreground">
          The record types of this column cannot be searched while their apps are off.
        </p>
      ) : (
        <Command shouldFilter={false}>
          {kinds.length > 1 && (
            <Tabs
              value={kind}
              onValueChange={(next) => setKind(kinds.find((item) => item === next))}
            >
              <TabsList aria-label="Record type">
                {kinds.map((option) => (
                  <TabsTrigger key={option} value={option}>
                    {recordTypes[option].plural}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          <CommandInput
            aria-label={`Search ${recordTypes[kind].plural.toLowerCase()}`}
            placeholder={`Search ${recordTypes[kind].plural.toLowerCase()}`}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {results.error ? (
              <ErrorState
                variant="inline"
                title="Search failed"
                description="Try again in a moment."
              />
            ) : (
              <CommandEmpty>
                {search.pending || results.isPending ? "Searching…" : "No records found."}
              </CommandEmpty>
            )}
            {(search.pending ? [] : (results.data ?? [])).map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                onSelect={() => choose({ entityType: kind, entityId: item.id, title: item.title })}
              >
                <ReferenceIcon
                  reference={{ entityType: kind, entityId: item.id, title: item.title }}
                />
                <span className="truncate">{item.title}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      )}
    </div>
  );
}
