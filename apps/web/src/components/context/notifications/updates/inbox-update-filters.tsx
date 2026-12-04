import type { NotificationFilters } from "../notification-filters";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { CheckCheck } from "lucide-react";

const statuses = [
  { value: "unread", label: "Unread" },
  { value: "all", label: "All" },
  { value: "read", label: "Read" },
] as const;

const types = [
  { value: "all", label: "Everything" },
  { value: "mention", label: "Mentions" },
  { value: "reply", label: "Replies" },
  { value: "assignment", label: "Assignments" },
  { value: "message", label: "Messages" },
] as const;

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
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-6">
      <SegmentedControl
        aria-label="Update status"
        value={filters.status?.values[0] ?? "all"}
        options={statuses}
        onValueChange={(value) =>
          onFilters({
            ...filters,
            status: value === "all" ? undefined : { operator: "is", values: [value] },
          })
        }
      />
      {/* Narrow screens put the type filter on its own scrolling row, below status and Read all. */}
      <div className="order-last w-full overflow-x-auto md:order-none md:w-auto">
        <SegmentedControl
          aria-label="Update type"
          value={filters.type?.values[0] ?? "all"}
          options={types}
          onValueChange={(value) =>
            onFilters({
              ...filters,
              type: value === "all" ? undefined : { operator: "is", values: [value] },
            })
          }
        />
      </div>
      <PendingButton
        variant="ghost"
        size="sm"
        className="ml-auto"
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
