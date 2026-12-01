import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import type { ReactNode } from "react";

import { MemberRole } from "./member-role";
import type { MemberRowData } from "./member-row";
import { SkeletonText } from "@/components/feedback/skeleton-text";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Skeleton } from "@/components/ui/skeleton";

export function MemberMobileSkeleton() {
  return (
    <>
      <div className="flex items-center gap-2">
        <Skeleton className="size-6" />
        <div className="min-w-0 flex-1">
          <div className="flex h-lh items-center">
            <SkeletonText width="70%" />
          </div>
          <div className="flex h-lh items-center text-sm">
            <SkeletonText />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
        {Array.from({ length: 2 }, (_, index) => (
          <div key={index} className="col-span-3 grid grid-cols-subgrid">
            <div className="flex h-lh items-center">
              <SkeletonText />
            </div>
            <div className="col-span-2 flex h-lh items-center">
              <SkeletonText width="70%" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** A member as a card on narrow screens, where the table's columns do not fit. */
export function MemberMobileRow({
  member,
  disabled,
  onRoleChange,
  actions,
}: {
  member: MemberRowData;
  disabled: boolean;
  onRoleChange: (member: MemberRowData, role: OrganizationRole) => void;
  actions: ReactNode;
}) {
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <PersonAvatar name={member.name} image={member.image} />
        <div className="min-w-0 flex-1">
          <p className="font-medium wrap-anywhere">
            {member.name}
            {member.self && <span className="font-normal text-muted-foreground"> (you)</span>}
          </p>
          <p className="text-sm wrap-anywhere text-muted-foreground">{member.email}</p>
        </div>
        {actions}
      </div>
      <dl className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Role</dt>
        <dd className="col-span-2">
          <MemberRole member={member} disabled={disabled} onRoleChange={onRoleChange} />
        </dd>
        <dt className="text-muted-foreground">Joined</dt>
        <dd className="col-span-2">
          <Timestamp value={member.joinedAt} format="date" />
        </dd>
      </dl>
    </>
  );
}
