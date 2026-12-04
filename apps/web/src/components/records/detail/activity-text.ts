import { activityFieldLabels, type Activity } from "@substrate/contracts/activity";

/** The action in lower case, then the changed fields, as in "updated record · Name, Notes". */
export function recordActivityText(item: Activity) {
  const fields = item.changedFields.map((field) => activityFieldLabels[field]).join(", ");
  return `${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}${fields ? ` · ${fields}` : ""}`;
}
