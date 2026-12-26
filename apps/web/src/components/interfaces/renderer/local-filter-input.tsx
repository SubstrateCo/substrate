import { useInterfaceRendererContext } from "./renderer-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { Search, X } from "lucide-react";

export function LocalFilterInput({
  filterKey,
  label,
  placeholder = "Filter…",
}: {
  filterKey: string;
  label: string;
  placeholder?: string;
}) {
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
          placeholder={placeholder}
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
