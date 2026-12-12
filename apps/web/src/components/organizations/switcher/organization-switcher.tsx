import type { AttentionSummary } from "@substrate/contracts/attention";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { ErrorState } from "../../feedback/states/error-state";
import { SkeletonText } from "../../feedback/states/skeleton-text";
import { WorkspaceTile } from "../workspace-tile";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { badgeCount } from "@/components/feedback/badges/badge-count";
import { CountBadge } from "@/components/feedback/badges/count-badge";
import { emphasisVariants } from "@/components/layout/emphasis";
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
import { useMediaQuery } from "@/hooks/use-media-query";
import { initials } from "@/lib/people/initials";
import { resourceState } from "@/lib/resource-state";
import {
  currentOrganizationQueryOptions,
  organizationsQueryOptions,
} from "@/queries/organizations/options";
import { useActivateOrganization } from "@/queries/organizations/selection-mutations";
import { cn } from "cn";
import { Check, ChevronDown, LockKeyhole, Settings } from "lucide-react";
import { toast } from "sonner";

export function OrganizationSwitcher({
  organizationId,
  attention,
}: {
  organizationId: string;
  attention: AttentionSummary["organizations"];
}) {
  const [open, setOpen] = useState(false);
  const current = useQuery(currentOrganizationQueryOptions(organizationId));
  const name = (current.isSuccess && current.data.name) || "Workspace";
  const logo = current.isSuccess ? current.data.logo : null;
  const organizationsQuery = useQuery({ ...organizationsQueryOptions(), enabled: open });
  const organizations = resourceState(organizationsQuery).data ?? [];
  const switchOrganization = useActivateOrganization();
  const meetingOpen = !!useMeetingWorkspace()?.selection;
  const pending = switchOrganization.isPending;
  const mobile = useMediaQuery("(max-width: 767px)");
  const hasOtherAttention = attention.some(
    (row) => row.organizationId !== organizationId && row.count > 0,
  );
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        variant={mobile ? "outline" : "workspace"}
        size={mobile ? "selection" : "icon-lg"}
        className={cn("relative", mobile && "w-full min-w-0 justify-start")}
        aria-label={`Switch workspace, current: ${name}${hasOtherAttention ? ", unread activity in other workspaces" : ""}`}
        disabled={pending}
        aria-busy={pending}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-6 items-center justify-center overflow-hidden rounded-md text-xs",
            emphasisVariants({ reason: "initials" }),
          )}
        >
          {pending ? (
            <Spinner aria-hidden="true" role="presentation" />
          ) : (
            <Image src={logo} className="size-full object-contain" fallback={initials(name)} />
          )}
        </span>
        {mobile && (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{name}</span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
          </>
        )}
        {hasOtherAttention && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-rail"
          />
        )}
      </Button>
    </DropdownMenuTrigger>
  );
  return (
    <div className="relative min-w-0 md:shrink-0">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        {mobile ? (
          trigger
        ) : (
          <ActionTooltip
            label={
              <>
                {name}
                {hasOtherAttention && " · Unread activity in other workspaces"}
              </>
            }
            side="right"
          >
            {trigger}
          </ActionTooltip>
        )}
        <DropdownMenuContent
          align="start"
          side={mobile ? "bottom" : "right"}
          sideOffset={12}
          // oxlint-disable-next-line shadcn/no-restyle -- Keep the workspace list and its meeting guidance at a stable, readable width.
          className="w-80 max-w-sm"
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
          {resourceState(organizationsQuery).status === "loading" && !organizations.length && (
            <div role="status" aria-label="Loading workspaces">
              <div aria-hidden="true">
                <div className="flex items-center gap-3 px-2 py-2 text-sm">
                  <SwitcherItemContent />
                </div>
                <div className="flex items-center gap-3 px-2 py-2 text-sm">
                  <SwitcherItemContent />
                </div>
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
                disabled={isCurrent || meetingOpen}
                aria-current={isCurrent ? "true" : undefined}
                aria-describedby={meetingOpen ? "workspace-meeting-restriction" : undefined}
                aria-label={`${organization.name}${isCurrent ? " (current)" : ""}${attentionCount > 0 ? `, ${attentionCount} unread ${attentionCount === 1 ? "item" : "items"}` : ""}`}
                variant="workspace"
                onSelect={() =>
                  switchOrganization.mutate(organization.id, {
                    onError: (error) =>
                      toast.error(
                        actionErrorMessage(
                          error,
                          "We couldn’t switch workspaces. Your current workspace is still open. Try again.",
                        ),
                      ),
                  })
                }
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
        <span className="block truncate">
          {organization?.name ?? <SkeletonText width="8rem" />}
        </span>
        {current && <span className="block text-xs text-muted-foreground">Current workspace</span>}
      </span>
      {attentionCount > 0 && (
        <CountBadge aria-label={`${attentionCount} unread items`}>
          {badgeCount(attentionCount)}
        </CountBadge>
      )}
      {current && <Check aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
}
