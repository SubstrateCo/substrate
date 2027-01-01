import type { AttentionSummary } from "@substrate/contracts/attention";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { WorkspaceTile } from "../workspace-tile";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { useMeetingWorkspace } from "@/components/meetings/meeting-context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { Spinner } from "@/components/ui/spinner";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { badgeCount } from "@/lib/format/number";
import { initials } from "@/lib/people/initials";
import { resourceState } from "@/lib/resource-state";
import {
  currentOrganizationQueryOptions,
  organizationsQueryOptions,
} from "@/queries/organizations/options";
import { useSwitchOrganization } from "@/queries/organizations/selection-mutations";
import { cn } from "cn";
import { Check, ChevronDown, LockKeyhole, Settings } from "lucide-react";

function attentionLabel(count: number) {
  return count === 1 ? "1 item needs attention" : `${count} items need attention`;
}

function SwitcherTrigger({
  organizationId,
  pending,
  mobile,
  otherWorkspaceCount,
}: {
  organizationId: string;
  pending: boolean;
  mobile: boolean;
  otherWorkspaceCount: number;
}) {
  const current = useQuery(currentOrganizationQueryOptions(organizationId));
  const workspace = current.isSuccess ? current.data : undefined;
  const name = workspace?.name || "Workspace";
  const activity =
    otherWorkspaceCount > 0 ? `Other workspaces: ${attentionLabel(otherWorkspaceCount)}` : "";
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        variant={mobile ? "ghost" : "rail"}
        size={mobile ? "selection" : "icon"}
        aria-label={`Switch workspace, current: ${name}${activity ? `, ${activity}` : ""}`}
        disabled={pending}
        aria-busy={pending}
      >
        <span
          aria-hidden="true"
          className="flex size-6 items-center justify-center overflow-hidden rounded-md text-xs font-semibold"
        >
          {pending ? (
            <Spinner aria-hidden="true" role="presentation" />
          ) : (
            <Image src={workspace?.logo} layout="fill" fit="contain" fallback={initials(name)} />
          )}
        </span>
        {mobile && <span className="min-w-0 flex-1 truncate text-left">{name}</span>}
        {otherWorkspaceCount > 0 && (
          <span
            data-slot="button-badge"
            aria-hidden="true"
            className={
              mobile ? "inline-flex" : "pointer-events-none absolute -top-1 -right-0.5 inline-flex"
            }
          >
            <CountBadge className={mobile ? undefined : "h-4 min-w-4 px-1 ring-2 ring-rail"}>
              {badgeCount(otherWorkspaceCount)}
            </CountBadge>
          </span>
        )}
        {mobile && <ChevronDown aria-hidden="true" className="size-4 shrink-0" />}
      </Button>
    </DropdownMenuTrigger>
  );
  if (mobile) return trigger;
  return (
    <ActionTooltip label={`${name}${activity ? ` · ${activity}` : ""}`} side="right">
      {trigger}
    </ActionTooltip>
  );
}

export function OrganizationSwitcher({
  userId,
  organizationId,
  attention,
  otherWorkspaceCount,
}: {
  userId: string;
  organizationId: string;
  attention: AttentionSummary["organizations"];
  otherWorkspaceCount: number;
}) {
  const [open, setOpen] = useState(false);
  const organizationsQuery = useQuery({ ...organizationsQueryOptions(), enabled: open });
  const orgState = resourceState(organizationsQuery);
  const organizations = orgState.data ?? [];
  const mobile = !useMinWidth("md");
  const switchOrganization = useSwitchOrganization(userId, organizationId, !mobile);
  const meetingOpen = Boolean(useMeetingWorkspace()?.selection);
  const pending = switchOrganization.isPending;
  return (
    <div className="relative min-w-0 md:shrink-0">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <span className={cn("inline-grid grid-cols-1", mobile && "w-full min-w-0")}>
          <SwitcherTrigger
            organizationId={organizationId}
            pending={pending}
            mobile={mobile}
            otherWorkspaceCount={otherWorkspaceCount}
          />
        </span>
        <DropdownMenuContent
          align="start"
          side={mobile ? "bottom" : "right"}
          sideOffset={12}
          width="wide"
        >
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {meetingOpen && (
            <div
              id="workspace-meeting-restriction"
              role="note"
              className="mx-2 mt-1 mb-2 flex items-start gap-2 rounded-lg bg-inset p-3 text-xs text-muted-foreground"
            >
              <LockKeyhole aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Workspace switching paused</p>
                <p>Leave or close your meeting to switch workspaces.</p>
              </div>
            </div>
          )}
          {orgState.status === "loading" && (
            <div role="status" aria-label="Loading workspaces">
              <div aria-hidden="true">
                {[0, 1].map((key) => (
                  <div key={key} className="flex items-center gap-3 px-2 py-2 text-sm">
                    <SwitcherItemContent />
                  </div>
                ))}
              </div>
            </div>
          )}
          {organizationsQuery.error && (
            <ErrorState
              variant="compact"
              title="Couldn’t load workspaces"
              description="Try again to update your workspace list."
              onRetry={() => void organizationsQuery.refetch()}
            />
          )}
          {organizations.map((organization) => {
            const isCurrent = organization.id === organizationId;
            const attentionCount =
              attention.find((row) => row.organizationId === organization.id)?.count ?? 0;
            return (
              <DropdownMenuItem
                key={organization.id}
                disabled={isCurrent || meetingOpen || pending}
                aria-current={isCurrent ? "true" : undefined}
                aria-describedby={meetingOpen ? "workspace-meeting-restriction" : undefined}
                aria-label={`${organization.name}${isCurrent ? " (current)" : ""}${attentionCount > 0 ? `, ${attentionLabel(attentionCount)}` : ""}`}
                variant="workspace"
                onSelect={() => switchOrganization.mutate(organization.id)}
              >
                <SwitcherItemContent
                  organization={organization}
                  current={isCurrent}
                  attentionCount={attentionCount}
                />
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link to="/organizations" className="gap-3 px-2 py-2">
              <Settings />
              Manage workspaces
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
      <span className="min-w-0 flex-1" title={organization?.name}>
        <span className={cn("block truncate", attentionCount > 0 && !current && "font-semibold")}>
          {organization?.name ?? <SkeletonText width="8rem" />}
        </span>
        {current && <span className="block text-xs text-muted-foreground">Current workspace</span>}
      </span>
      {attentionCount > 0 && <CountBadge aria-hidden>{badgeCount(attentionCount)}</CountBadge>}
      {current && <Check aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
}
