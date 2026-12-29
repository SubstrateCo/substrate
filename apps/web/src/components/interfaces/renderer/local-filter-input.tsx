import { useInterfaceRendererContext } from "./renderer-context";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { Search, X } from "lucide-react";

export function LocalFilterHeader({
  title,
  name,
  filterKey,
}: {
  title: string | undefined;
  name: string;
  filterKey: string | null;
}) {
  if (!title && !filterKey) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {title && (
        <Heading level={3} variant="title">
          {title}
        </Heading>
      )}
      {filterKey && <LocalFilterInput filterKey={filterKey} label={`Filter ${name}`} />}
    </div>
  );
}

function LocalFilterInput({ filterKey, label }: { filterKey: string; label: string }) {
  const { filters, setFilter } = useInterfaceRendererContext();
  const value = filters[filterKey] ?? "";

  return (
    <div className="flex max-w-sm items-center gap-1.5">
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden="true" />
        </InputGroupAddon>
        <Input
          type="search"
          data-slot="input-group-control"
          aria-label={label}
          placeholder="Filter…"
          value={value}
          onChange={(event) => setFilter(filterKey, event.target.value)}
        />
      </InputGroup>
      {value.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`Clear ${label}`}
          onClick={() => setFilter(filterKey, "")}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
