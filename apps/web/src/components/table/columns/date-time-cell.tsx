import { Timestamp } from "../../time/timestamp";
import { useCellContext } from "../table";
import { dateTimeValue, type DateTimeInput } from "./date-time";

export function DateTimeCell() {
  const cell = useCellContext<number | undefined>();
  return <DateTimeDisplay value={cell.getValue()} />;
}

export function DateTimeDisplay({ value }: { value: DateTimeInput }) {
  const timestamp = dateTimeValue(value);
  if (timestamp === undefined)
    return (
      <span aria-label="No date" className="text-muted-foreground">
        —
      </span>
    );
  return <Timestamp value={timestamp} format="datetime" />;
}
