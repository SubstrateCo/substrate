import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useRef } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SkeletonPropertyRows, SkeletonText } from "@/components/feedback/states/skeleton-text";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsPanel } from "@/components/layout/settings-page";
import { PersonAvatar } from "@/components/people/person-avatar";
import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  invitationRoles,
  memberActions,
  organizationRoles,
  primaryRole,
  roleLabel,
} from "@/lib/organizations/member-policy";
import { resourceState } from "@/lib/resource-state";
import { sessionQueryOptions } from "@/queries/auth/session";
import { useOrganizationMutations } from "@/queries/organizations/mutations";
import {
  currentOrganizationQueryOptions,
  organizationQueryOptions,
} from "@/queries/organizations/options";
import { UserMinus, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";

type MemberRowData = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  role: string;
  joinedAt: Date | string;
  self: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
};

type PendingChange =
  | { kind: "role"; member: MemberRowData; role: OrganizationRole }
  | { kind: "remove"; member: MemberRowData };

const roleOrder = { owner: 0, admin: 1, member: 2 } as const;

const roleCapabilities: Record<OrganizationRole, string> = {
  member: "work in the channels and projects they are added to.",
  admin: "manage settings and resource cleanup, invite people, and remove members.",
  owner: "manage invitations, roles, and other owners.",
};

export function OrganizationMembers({ organizationId }: { organizationId: string }) {
  const organization = useQuery(organizationQueryOptions(organizationId));
  const session = useQuery({ ...sessionQueryOptions(), staleTime: Infinity });
  const viewer = useQuery(currentOrganizationQueryOptions(organizationId));
  const { changeRole, removeMember } = useOrganizationMutations(organizationId);
  const viewerUserId = session.data?.user.id ?? "";
  const viewerRole = viewer.data?.role ?? "member";
  const resource = resourceState(organization);
  const members = resource.data?.members.map((member) => ({
    id: member.id,
    name: member.user.name,
    email: member.user.email,
    image: member.user.image,
    role: member.role,
    joinedAt: member.createdAt,
    self: member.userId === viewerUserId,
    ...memberActions({
      viewerRole,
      viewerUserId,
      memberRole: member.role,
      memberUserId: member.userId,
    }),
  }));
  members?.sort(
    (a, b) =>
      roleOrder[primaryRole(a.role)] - roleOrder[primaryRole(b.role)] ||
      a.name.localeCompare(b.name),
  );
  const changing = changeRole.isPending || removeMember.isPending;
  const onRetry = () => void organization.refetch();
  const list = useRef<HTMLDivElement>(null);
  const {
    value: confirming,
    open: confirm,
    close: closeConfirm,
    restoreFocus,
  } = useStateDialog<PendingChange>(list);
  const blocked = resource.status === "unavailable";
  const close = () => {
    closeConfirm();
    changeRole.reset();
    removeMember.reset();
  };
  const roleControl = useMemo(
    () => ({
      disabled: changing,
      onRoleChange: (member: MemberRowData, role: OrganizationRole) =>
        confirm({ kind: "role", member, role }),
    }),
    [changing, confirm],
  );
  const columns = useMemo(() => memberColumns(roleControl), [roleControl]);
  const rowActions = useMemo(
    () => ({
      label: (member: MemberRowData) => `Actions for ${member.name}`,
      render: (member: MemberRowData) =>
        member.canRemove && (
          <RowAction
            label={`Remove ${member.name}`}
            destructive
            disabled={changing}
            onClick={() => confirm({ kind: "remove", member })}
          >
            <UserMinus aria-hidden="true" />
          </RowAction>
        ),
    }),
    [changing, confirm],
  );
  return (
    <SettingsPanel
      title="Members"
      description="People in this organization and what they can do."
      actions={
        blocked
          ? undefined
          : invitationRoles(viewerRole).length > 0 && (
              <Button asChild variant="outline" size="sm">
                <Link to="/settings/organization/invitations">
                  <UserPlus aria-hidden="true" />
                  Invite people
                </Link>
              </Button>
            )
      }
    >
      <div ref={list} tabIndex={-1} className="flex flex-1 flex-col gap-3">
        <AppTable
          name="Members"
          columns={columns}
          data={members ?? []}
          getRowId={(member) => member.id}
          loading={resource.status === "loading"}
          loadingMessage="Loading members"
          error={resource.status === "stale" ? null : resource.error}
          errorTitle="Couldn’t load members"
          onRetry={blocked ? undefined : onRetry}
          empty={{
            icon: Users,
            title: "No members yet",
            description: "People appear here after they accept an invitation.",
          }}
          rowActions={rowActions}
          mobileSkeleton={
            <>
              <div className="flex items-center gap-2">
                <div className="size-6">
                  <Skeleton />
                </div>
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
                <SkeletonPropertyRows count={2} />
              </div>
            </>
          }
          renderMobileRow={(member) => (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <PersonAvatar name={member.name} image={member.image} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium wrap-anywhere">
                    {member.name}
                    {member.self && (
                      <span className="font-normal text-muted-foreground"> (you)</span>
                    )}
                  </p>
                  <p className="text-sm wrap-anywhere text-muted-foreground">{member.email}</p>
                </div>
                <RowActions label={rowActions.label(member)}>
                  {rowActions.render(member)}
                </RowActions>
              </div>
              <dl className="grid grid-cols-3 items-center gap-x-3 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Role</dt>
                <dd className="col-span-2">
                  <MemberRole member={member} {...roleControl} />
                </dd>
                <dt className="text-muted-foreground">Joined</dt>
                <dd className="col-span-2">
                  <Timestamp value={member.joinedAt} format="date" />
                </dd>
              </dl>
            </>
          )}
        />
      </div>
      {!blocked && confirming && (
        <ConfirmDialog
          {...memberChangeCopy(confirming)}
          pending={changing}
          error={changeRole.error ?? removeMember.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() => {
            const memberId = confirming.member.id;
            const onSuccess = () => {
              toast.success(confirming.kind === "role" ? "Role changed" : "Member removed");
              close();
            };
            if (confirming.kind === "role")
              changeRole.mutate({ memberId, role: confirming.role }, { onSuccess });
            else removeMember.mutate(memberId, { onSuccess });
          }}
        />
      )}
    </SettingsPanel>
  );
}

function memberChangeCopy(change: PendingChange) {
  const { member } = change;
  if (change.kind === "remove") {
    return {
      destructive: true,
      title: `Remove ${member.name}?`,
      description:
        "They lose access to this organization’s conversations, projects, and tasks right away. You can invite them again later.",
      confirmLabel: "Remove member",
      errorDescription: "We couldn’t remove this member. Please try again.",
    };
  }
  const { role } = change;
  const currentRole = roleLabel(member.role).toLowerCase();
  const nextRole = `${role === "admin" ? "an" : "a"} ${roleLabel(role).toLowerCase()}`;
  return {
    title: `Make ${member.name} ${nextRole}?`,
    description: `${member.name} is ${currentRole === "admin" ? "an" : "a"} ${currentRole} now. As ${nextRole}, they can ${roleCapabilities[role]}`,
    confirmLabel: `Make ${role}`,
    errorDescription: "We couldn’t change this role. Please try again.",
  };
}

type RoleControl = {
  disabled: boolean;
  onRoleChange: (member: MemberRowData, role: OrganizationRole) => void;
};

function MemberRole({ member, disabled, onRoleChange }: RoleControl & { member: MemberRowData }) {
  const role = primaryRole(member.role);
  if (!member.canChangeRole)
    return <span className="px-2.5 text-muted-foreground">{roleLabel(member.role)}</span>;
  return (
    <div className="grid w-28">
      <OptionSelect
        value={role}
        disabled={disabled}
        options={organizationRoles}
        onChange={(value) => {
          if (value !== role) onRoleChange(member, value);
        }}
        trigger={{
          variant: "ghost",
          size: "sm",
          width: "fill",
          "aria-label": `Role for ${member.name}`,
        }}
      />
    </div>
  );
}

const column = createAppColumnHelper<MemberRowData>();

function memberColumns(roleControl: RoleControl) {
  return column.columns([
    column.accessor("name", {
      header: "Member",
      meta: { controls: true },
      cell: ({ row: { original: member } }) => (
        <span className="flex min-w-0 items-center gap-2">
          <PersonAvatar name={member.name} image={member.image} />
          <span className="truncate font-medium" title={member.name}>
            {member.name}
            {member.self && <span className="font-normal text-muted-foreground"> (you)</span>}
          </span>
        </span>
      ),
    }),
    column.accessor("email", {
      header: "Email",
      cell: ({ getValue }) => (
        <span className="block truncate text-muted-foreground" title={getValue()}>
          {getValue()}
        </span>
      ),
    }),
    column.accessor("joinedAt", {
      header: "Joined",
      meta: { width: "w-28", hideBelow: "@3xl" },
      cell: ({ getValue }) => (
        <span className="text-muted-foreground">
          <Timestamp value={getValue()} format="date" />
        </span>
      ),
    }),
    column.accessor((member) => roleLabel(member.role), {
      id: "role",
      header: "Role",
      meta: { width: "w-36", controls: true },
      cell: ({ row }) => <MemberRole member={row.original} {...roleControl} />,
    }),
  ]);
}
