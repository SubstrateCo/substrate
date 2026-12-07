/** "Nov 4", or "Nov 4, 2027" outside this year, as the web's short dates read. */
export function shortDate(value: string | Date, now = new Date()) {
  const date = new Date(value);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}

/** "Nov 4, 2026, 3:30 PM": a record's full date and time. */
export function dateTime(value: string | Date) {
  return new Date(value).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
