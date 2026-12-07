const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const sameYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const otherYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/**
 * The web's relative timestamp for lists: "now", "5m", "3h", "6d", then a short date such as
 * "Oct 3" (with the year when it is another year).
 */
export function shortAgo(value: string, now = Date.now()) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  const elapsed = now - at.getTime();
  if (elapsed >= 7 * day) {
    const format = at.getFullYear() === new Date(now).getFullYear() ? sameYear : otherYear;
    return format.format(at);
  }
  if (elapsed >= day) return `${Math.floor(elapsed / day)}d`;
  if (elapsed >= hour) return `${Math.floor(elapsed / hour)}h`;
  if (elapsed >= minute) return `${Math.floor(elapsed / minute)}m`;
  return "now";
}
