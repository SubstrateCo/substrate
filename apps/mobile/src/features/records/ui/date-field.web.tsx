import { validDate } from "../format";
import { TextField } from "./fields";

/** The web preview types the date, as the browser's date input is not a text field. */
export function DateField({
  label,
  value,
  onChange,
  description,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
}) {
  const invalid = value !== "" && !validDate(value);
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      placeholder="YYYY-MM-DD"
      keyboardType="numbers-and-punctuation"
      autoCorrect={false}
      maxLength={10}
      description={description ?? "Leave empty for no date."}
      error={invalid ? "Use a real date, like 2026-12-31." : null}
    />
  );
}
