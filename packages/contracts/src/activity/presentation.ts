import { activityFieldLabels, type Activity } from "./activity.ts";

/** Shared wording for record activity on desktop and mobile. */
export function recordActivityText(item: Pick<Activity, "label" | "changedFields">) {
  const fields = item.changedFields.map((field) => activityFieldLabels[field]).join(", ");
  return `${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}${fields ? ` · ${fields}` : ""}`;
}

/** Newest first, with a stable tie-break for events at the same instant. */
export function orderActivity<T extends { id: string; createdAt: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const time = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (time !== 0) return time;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  });
}
