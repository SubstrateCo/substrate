import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, X } from "lucide-react";

export function DirectorySearch({
  name,
  placeholder,
  value,
  filtered,
  pending,
  onChange,
  onSearch,
  onClear,
}: {
  name: string;
  placeholder: string;
  value: string;
  filtered: boolean;
  pending: boolean;
  onChange: (value: string) => void;
  onSearch: () => void;
  onClear: () => void;
}) {
  return (
    <form
      role="search"
      aria-label={`Search ${name}`}
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch();
      }}
    >
      <div className="w-full sm:max-w-sm">
        <Input
          type="search"
          aria-label={`Search ${name}`}
          placeholder={placeholder}
          value={value}
          maxLength={200}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <PendingButton type="submit" variant="outline" pending={pending}>
        <Search aria-hidden="true" data-icon="inline-start" />
        Search
      </PendingButton>
      {(value || filtered) && (
        <Button type="button" variant="ghost" onClick={onClear}>
          <X aria-hidden="true" data-icon="inline-start" />
          Clear
        </Button>
      )}
    </form>
  );
}
