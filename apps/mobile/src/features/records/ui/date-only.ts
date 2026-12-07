import { localInstant } from "../format";

/** A `YYYY-MM-DD` value as local midnight, or null when it is empty or not a real date. */
export function dateOnlyToDate(value: string) {
  return value ? localInstant(value, "00:00") : null;
}

/** The local calendar day of a date, as `YYYY-MM-DD`. */
export function dateToDateOnly(date: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
