import type { NotificationFilters } from "../notification-filters";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { OptionSelect } from "@/components/forms/option-select";
import { CheckCheck } from "lucide-react";

export function InboxUpdateFilters({
  filters,
  onFilters,
  readingAll,
  hasUnread,
  onReadAll,
}: {
  filters: NotificationFilters;
  onFilters: (filters: NotificationFilters) => void;
  readingAll: boolean;
  hasUnread: boolean;
  onReadAll: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b px-4 py-2 md:px-6">
      <div className="flex min-w-0 items-center gap-1">
        <OptionSelect
          value={filters.status?.values[0] ?? "all"}
          options={[
            { value: "unread", label: "Unread" },
            { value: "all", label: "All updates" },
            { value: "read", label: "Read" },
          ]}
          onChange={(value) =>
            onFilters({
              ...filters,
              status: value === "all" ? undefined : { operator: "is", values: [value] },
            })
          }
          trigger={{ "aria-label": "Update status", size: "sm", variant: "ghost" }}
        />
        <OptionSelect
          value={filters.type?.values[0] ?? "all"}
          options={[
            { value: "all", label: "All types" },
            { value: "mention", label: "Mentions" },
            { value: "reply", label: "Replies" },
            { value: "assignment", label: "Assignments" },
            { value: "message", label: "Messages" },
          ]}
          onChange={(value) =>
            onFilters({
              ...filters,
              type: value === "all" ? undefined : { operator: "is", values: [value] },
            })
          }
          trigger={{ "aria-label": "Update type", size: "sm", variant: "ghost" }}
        />
      </div>
      <PendingButton
        variant="ghost"
        size="sm"
        aria-label="Mark all as read"
        pending={readingAll}
        disabled={!hasUnread}
        onClick={onReadAll}
      >
        <CheckCheck aria-hidden="true" />
        <span className="hidden sm:inline">Mark all as read</span>
        <span className="sm:hidden">Read all</span>
      </PendingButton>
    </div>
  );
}
