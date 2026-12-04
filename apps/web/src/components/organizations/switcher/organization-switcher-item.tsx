import { SkeletonText } from "../../feedback/states/skeleton-text";
import { WorkspaceTile } from "../workspace-tile";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Check } from "lucide-react";

export function OrganizationSwitcherItem({
  organization,
  current,
  attentionCount,
  onSelect,
}: {
  organization: { id: string; name: string; logo?: string | null };
  current: boolean;
  attentionCount: number;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      disabled={current}
      aria-label={`${organization.name}${current ? " (current)" : ""}${attentionCount > 0 ? `, ${attentionCount} unread ${attentionCount === 1 ? "item" : "items"}` : ""}`}
      variant="workspace"
      onSelect={onSelect}
    >
      <SwitcherItemContent
        organization={organization}
        current={current}
        attentionCount={attentionCount}
      />
    </DropdownMenuItem>
  );
}

export function OrganizationSwitcherItemSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2 py-2 text-sm">
      <SwitcherItemContent />
    </div>
  );
}

function SwitcherItemContent({
  organization,
  current,
  attentionCount = 0,
}: {
  organization?: { name: string; logo?: string | null };
  current?: boolean;
  attentionCount?: number;
}) {
  return (
    <>
      <WorkspaceTile name={organization?.name} logo={organization?.logo} />
      <span className="min-w-0 flex-1 truncate" title={organization?.name}>
        {organization?.name ?? <SkeletonText width="8rem" />}
      </span>
      {attentionCount > 0 && (
        <CountBadge aria-label={`${attentionCount} unread items`}>
          {badgeCount(attentionCount)}
        </CountBadge>
      )}
      {current && <Check className="size-4 shrink-0" />}
    </>
  );
}
