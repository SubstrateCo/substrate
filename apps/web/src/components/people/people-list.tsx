import { personFilter } from "@substrate/contracts/people/picker";

import { Fragment, useState, type ReactNode } from "react";

import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { peopleFilterThreshold } from "@/lib/people/people-list";
import { cn } from "cn";

type Searchable = { name: string; email?: string | null };

/** The filter above a long list of people. */
export function PeopleFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Input
      type="search"
      aria-label={label}
      placeholder="Filter by name or email"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/**
 * People and agents with access to or membership of something. A long list gets a filter and
 * scrolls inside a fixed height, so the controls around it stay in view. With `fill`, the list
 * takes the remaining height of a flex column instead, such as a sheet.
 */
export function PeopleList<T>({
  label,
  items,
  searchable,
  itemKey,
  renderItem,
  fill = false,
}: {
  label: string;
  items: readonly T[];
  searchable: (item: T) => Searchable;
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  fill?: boolean;
}) {
  const [query, setQuery] = useState("");
  const long = items.length > peopleFilterThreshold;
  const matches = personFilter(query);
  const shown = long ? items.filter((item) => matches(searchable(item))) : items;
  return (
    <div className={cn("min-w-0 gap-2", fill ? "flex min-h-0 flex-1 flex-col" : "grid")}>
      {long && (
        <div className="flex w-full min-w-0 shrink-0">
          <PeopleFilter label={`Filter ${label.toLowerCase()}`} value={query} onChange={setQuery} />
        </div>
      )}
      <ul
        aria-label={label}
        className={cn(
          "grid min-w-0 content-start gap-1",
          fill && "min-h-0 flex-1 overflow-y-auto overscroll-contain",
          long && !fill && "max-h-80 overflow-y-auto overscroll-contain",
        )}
      >
        {shown.map((item) => (
          <Fragment key={itemKey(item)}>{renderItem(item)}</Fragment>
        ))}
      </ul>
      {long && !shown.length && <FieldDescription role="status">No one matches.</FieldDescription>}
    </div>
  );
}
