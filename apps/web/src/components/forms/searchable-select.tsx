import { cloneElement, useRef, useState, type ReactElement, type ReactNode } from "react";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, ChevronDown } from "lucide-react";

export type SearchableSelectTriggerProps = {
  children?: ReactNode;
  disabled?: boolean;
  role?: string;
  "aria-expanded"?: boolean;
};

/**
 * Reusable Radix Popover + cmdk Command wrapper for searchable pickers.
 */
export function SearchableSelect({
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  disabled,
  trigger,
  triggerContent,
  header,
  searchLabel,
  searchPlaceholder = searchLabel,
  shouldFilter = true,
  query,
  onQueryChange,
  empty,
  status,
  footer,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  trigger: ReactElement<SearchableSelectTriggerProps>;
  triggerContent: ReactNode;
  header?: ReactNode;
  searchLabel: string;
  searchPlaceholder?: string;
  shouldFilter?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  empty: ReactNode;
  status?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = controlledOnOpenChange ?? setUncontrolledOpen;
  const triggerDisabled = Boolean(disabled || trigger.props.disabled);
  const resolvedOpen = triggerDisabled ? false : open;

  return (
    <Popover
      open={resolvedOpen}
      onOpenChange={(next) => {
        if (!triggerDisabled) setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        {cloneElement(
          trigger,
          {
            disabled: triggerDisabled,
            role: trigger.props.role ?? "combobox",
            "aria-expanded": resolvedOpen,
          },
          triggerContent,
          <ChevronDown
            aria-hidden="true"
            className="ml-auto size-4 shrink-0 text-muted-foreground group-data-[variant=property]/button:opacity-0 group-data-[variant=property]/button:group-hover/button:opacity-100 group-data-[variant=property]/button:group-focus-visible/button:opacity-100"
          />,
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        variant="reference"
        width="wide"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {header}
        <Command label={searchLabel} shouldFilter={shouldFilter}>
          <div className="p-1.5 pb-0">
            <CommandInput
              ref={inputRef}
              aria-label={searchLabel}
              placeholder={searchPlaceholder}
              value={query}
              onValueChange={onQueryChange}
            />
          </div>
          <CommandList>
            <CommandEmpty>{empty}</CommandEmpty>
            {children}
          </CommandList>
        </Command>
        {status && (
          <div
            role="status"
            className="flex min-w-0 shrink-0 items-center gap-2 px-3 py-1.5 text-xs wrap-anywhere text-muted-foreground empty:hidden"
          >
            {status}
          </div>
        )}
        {footer}
      </PopoverContent>
    </Popover>
  );
}

export function SearchableSelectItem({
  value,
  keywords,
  selected,
  onSelect,
  "aria-label": ariaLabel,
  children,
}: {
  value: string;
  keywords?: string[];
  selected: boolean;
  onSelect: () => void;
  "aria-label"?: string;
  children: ReactNode;
}) {
  return (
    <CommandItem
      value={value}
      keywords={keywords}
      aria-label={ariaLabel}
      aria-selected={selected}
      onSelect={onSelect}
    >
      {children}
      {selected && <Check aria-hidden="true" className="ml-auto size-4 shrink-0" />}
    </CommandItem>
  );
}
