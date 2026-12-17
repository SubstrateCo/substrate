import { Link } from "@tanstack/react-router";

import { DateTimeDisplay } from "../../data-table/columns/date-time-cell";
import type { InvitationDetail } from "./invitation-columns";
import { invitationState } from "./invitation-state";
import { SkeletonPropertyRows, SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { roleLabel } from "@/lib/organizations/member-policy";
import { cn } from "cn";

export function InvitationStatus({ status, expired }: { status: string; expired: boolean }) {
  const { label, icon: Icon, className } = invitationState(status, expired);
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <Icon aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground", className)} />
      {label}
    </span>
  );
}

/** The details an invitation's table columns show, as a list for narrow screens. */
export function InvitationDetails({
  invitation,
  status,
}: {
  invitation: InvitationDetail;
  status: string;
}) {
  return (
    <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
      <dt className="text-muted-foreground">Role</dt>
      <dd className="col-span-2">{roleLabel(invitation.role)}</dd>
      <dt className="text-muted-foreground">Status</dt>
      <dd className="col-span-2">
        <InvitationStatus status={status} expired={invitation.expired} />
      </dd>
      <dt className="text-muted-foreground">Expires</dt>
      <dd className="col-span-2">
        <DateTimeDisplay value={invitation.expiresAt} />
      </dd>
    </dl>
  );
}

/** Decline and accept buttons for an invitation sent to the viewer. */
export function InvitationResponseButtons({
  id,
  name,
  declining,
  onDecline,
}: {
  id: string;
  name: string;
  declining: boolean;
  onDecline: () => void;
}) {
  return (
    <>
      <Button
        type="button"
        variant="destructive-ghost"
        size="sm"
        disabled={declining}
        aria-label={`Decline invitation to ${name}`}
        onClick={onDecline}
      >
        Decline
      </Button>
      <Button asChild size="sm">
        <Link
          to="/accept-invitation/$invitationId"
          params={{ invitationId: id }}
          aria-label={`Accept invitation to ${name}`}
        >
          Accept
        </Link>
      </Button>
    </>
  );
}

export function InvitationSkeleton() {
  return (
    <>
      <div className="flex h-lh items-center">
        <SkeletonText width="70%" />
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
        <SkeletonPropertyRows count={3} />
      </div>
      <div className="h-7 w-24">
        <Skeleton />
      </div>
    </>
  );
}
