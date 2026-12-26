import { useHeaderContext } from "../table";
import { Button } from "@/components/ui/button";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

const sortIcons = { asc: ArrowUp, desc: ArrowDown };

export function SortHeader({ disabled = false }: { disabled?: boolean }) {
  const header = useHeaderContext();
  const sorting = header.column.getIsSorted();
  const Icon = sorting ? sortIcons[sorting] : ArrowUpDown;
  const end = header.column.columnDef.meta?.align === "end";
  return (
    <span className={`inline-grid max-w-full min-w-0 grid-cols-1 ${end ? "-me-2" : "-ms-2"}`}>
      <Button
        type="button"
        variant="disclosure"
        size="xs"
        disabled={disabled}
        onClick={header.column.getToggleSortingHandler()}
      >
        {end && <Icon aria-hidden="true" />}
        <span className="min-w-0 truncate">
          <header.FlexRender />
        </span>
        {!end && <Icon aria-hidden="true" />}
      </Button>
    </span>
  );
}
