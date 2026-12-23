import type { OperatorUserStatus } from "@substrate/contracts/operator";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Ban, Check, ListFilter, X } from "lucide-react";

const options: { value: OperatorUserStatus; label: string }[] = [
  { value: "all", label: "All users" },
  { value: "active", label: "Active" },
  { value: "banned", label: "Banned" },
];

export function UserStatusFilter({
  value,
  onChange,
}: {
  value: OperatorUserStatus;
  onChange: (value: OperatorUserStatus) => void;
}) {
  const label = options.find((option) => option.value === value)!.label;
  return (
    <div role="group" aria-label="User filters" className="flex flex-wrap items-center gap-2">
      <div className="flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-control-border bg-card text-xs">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={`Account status: ${label}`}>
              <ListFilter aria-hidden="true" data-icon="inline-start" />
              {value === "all" ? (
                "Filter"
              ) : (
                <>
                  Account status
                  <span className="mx-1 h-4 border-l" aria-hidden="true" />
                  <span className="text-muted-foreground">is</span>
                  <span className="mx-1 h-4 border-l" aria-hidden="true" />
                  {value === "banned" ? <Ban aria-hidden="true" /> : <Check aria-hidden="true" />}
                  {label}
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={8}>
            <DropdownMenuLabel>Account status</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(next) => {
                const option = options.find((option) => option.value === next);
                if (option) onChange(option.value);
              }}
            >
              {options.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {value !== "all" && (
          <div className="flex border-l">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove account status filter"
              onClick={() => onChange("all")}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
