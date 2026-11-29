import type { NotificationGroupFilters } from "@substrate/contracts/context/notification-groups";

import type { FilterField, FilterValue } from "@/components/filters";
import { Bell, CircleDot } from "lucide-react";

export type NotificationFilterFieldId = "status" | "type";
export type NotificationFilters = FilterValue<NotificationFilterFieldId>;

export const notificationFilterFields: FilterField<NotificationFilterFieldId>[] = [
  {
    id: "status",
    label: "Status",
    icon: CircleDot,
    kind: "option",
    operators: ["is"],
    options: [
      { value: "unread", label: "Unread" },
      { value: "read", label: "Read" },
    ],
  },
  {
    id: "type",
    label: "Type",
    icon: Bell,
    kind: "option",
    operators: ["is"],
    multiple: true,
    options: [
      { value: "mention", label: "Mention" },
      { value: "reply", label: "Reply" },
      { value: "assignment", label: "Assignment" },
      { value: "message", label: "Message" },
    ],
  },
];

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
