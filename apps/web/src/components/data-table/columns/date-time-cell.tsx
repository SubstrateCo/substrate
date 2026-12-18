import { Timestamp } from "../../time/timestamp";
import { useCellContext } from "../table";
import { toDate, type DateInput } from "@/lib/format/date";

export function DateTimeCell() {
  const cell = useCellContext<number | undefined>();
  return <DateTimeDisplay value={cell.getValue()} />;
}

export function DateTimeDisplay({ value }: { value: DateInput | null | undefined }) {
  const timestamp = toDate(value)?.getTime();
  if (timestamp === undefined)
    return (
      <span aria-label="No date" className="text-muted-foreground">
        —
      </span>
    );
  return <Timestamp value={timestamp} format="datetime" />;
}
