import type { NotificationGroupFilters } from "@substrate/contracts/context/notification-groups";

import type { FilterValue } from "@/components/filters";

type NotificationFilterFieldId = "status" | "type";
export type NotificationFilters = FilterValue<NotificationFilterFieldId>;

export function notificationFilterInput(value: NotificationFilters): NotificationGroupFilters {
  const status = value.status?.values[0];
  const kinds = ["assignment", "mention", "message", "reply"].filter((kind) =>
    value.type?.values.includes(kind),
  );
  return {
    filter: status === "read" || status === "unread" ? status : "all",
    kinds: kinds.length ? kinds.join(",") : undefined,
  };
}
