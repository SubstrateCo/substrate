import { cn } from "@/lib/utils";

type DateTimeMode = "date" | "time" | "datetime";

type DateTimeFieldProps = {
  mode?: DateTimeMode;
  value: Date | null;
  onChange: (value: Date | null) => void;
  label: string;
  placeholder?: string;
  clearable?: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
};

const inputType = { date: "date", time: "time", datetime: "datetime-local" } as const;

const pad = (value: number) => String(value).padStart(2, "0");

function toInput(mode: DateTimeMode, value: Date) {
  const date = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  const time = `${pad(value.getHours())}:${pad(value.getMinutes())}`;
  if (mode === "date") return date;
  if (mode === "time") return time;
  return `${date}T${time}`;
}

function fromInput(mode: DateTimeMode, text: string, base: Date | null) {
  if (!text) return null;
  if (mode === "time") {
    const [hours = 0, minutes = 0] = text.split(":").map(Number);
    const next = new Date(base ?? Date.now());
    next.setHours(hours, minutes, 0, 0);
    return next;
  }
  const [date = "", time = "00:00"] = text.split("T");
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes);
}

/** The web preview uses the browser's own date and time inputs. */
function DateTimeField({
  mode = "date",
  value,
  onChange,
  label,
  clearable = false,
  minimumDate,
  maximumDate,
  disabled = false,
  invalid = false,
  className,
}: DateTimeFieldProps) {
  return (
    <input
      type={inputType[mode]}
      aria-label={label}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      required={!clearable}
      min={minimumDate ? toInput(mode, minimumDate) : undefined}
      max={maximumDate ? toInput(mode, maximumDate) : undefined}
      value={value ? toInput(mode, value) : ""}
      onChange={(event) => onChange(fromInput(mode, event.currentTarget.value, value))}
      className={cn(
        "h-12 rounded-md border border-input bg-background px-3 text-base text-foreground",
        invalid && "border-destructive",
        className,
      )}
    />
  );
}

export { DateTimeField };
export type { DateTimeFieldProps, DateTimeMode };
