import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo, useRef } from "react";

import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsPanel } from "@/components/layout/settings";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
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

type MemberRow = {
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
  | { kind: "role"; member: MemberRow; role: OrganizationRole }
  | { kind: "remove"; member: MemberRow };

const roleOrder = { owner: 0, admin: 1, member: 2 } as const;
const roleCapabilities: Record<OrganizationRole, string> = {
  member: "work in the channels and projects they are added to.",
  admin: "manage settings and resource cleanup, invite people, and remove members.",
  owner: "manage invitations, roles, and other owners.",
};
const articleRole = (label: string) =>
  `${label.toLowerCase() === "admin" ? "an" : "a"} ${label.toLowerCase()}`;

export function OrganizationMembers({ organizationId }: { organizationId: string }) {
  const organization = useQuery(organizationQueryOptions(organizationId));
  const session = useQuery({ ...sessionQueryOptions(), staleTime: Infinity });
  const viewer = useQuery(currentOrganizationQueryOptions(organizationId));
  const { changeRole, removeMember } = useOrganizationMutations(organizationId);
  const viewerUserId = session.data?.user.id ?? "";
  const viewerRole = viewer.data?.role ?? "member";
  const resource = resourceState(organization);
  const members = resource.data?.members
    .map((m) => ({
      id: m.id,
      name: m.user.name,
      email: m.user.email,
      image: m.user.image,
      role: m.role,
      joinedAt: m.createdAt,
      self: m.userId === viewerUserId,
      ...memberActions({ viewerRole, viewerUserId, memberRole: m.role, memberUserId: m.userId }),
    }))
    .toSorted(
      (a, b) =>
        roleOrder[primaryRole(a.role)] - roleOrder[primaryRole(b.role)] ||
        a.name.localeCompare(b.name),
    );
  const changing = changeRole.isPending || removeMember.isPending;
  const list = useRef<HTMLDivElement>(null);
  const dialog = useStateDialog<PendingChange>(list);
  const blocked = resource.status === "unavailable";
  const close = () => {
    dialog.close();
    changeRole.reset();
    removeMember.reset();
  };
  const roleControl = useMemo(
    () => ({
      disabled: changing,
      onRoleChange: (member: MemberRow, role: OrganizationRole) =>
        dialog.open({ kind: "role", member, role }),
    }),
    [changing, dialog],
  );
  const columns = useMemo(() => memberColumns(roleControl), [roleControl]);
  const renderAction = (member: MemberRow) =>
    member.canRemove && (
      <RowAction
        label={`Remove ${member.name}`}
        destructive
        disabled={changing}
        onClick={() => dialog.open({ kind: "remove", member })}
      >
        <UserMinus aria-hidden="true" />
      </RowAction>
    );
  return (
    <SettingsPanel
      title="Members"
      description="People in this organization and what they can do."
      actions={
        !blocked &&
        invitationRoles(viewerRole).length > 0 && (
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
          onRetry={blocked ? undefined : () => void organization.refetch()}
          empty={{
            icon: Users,
            title: "No members yet",
            description: "People appear here after they accept an invitation.",
          }}
          rowActions={{ label: (m) => `Actions for ${m.name}`, render: renderAction }}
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
                <RowActions label={`Actions for ${member.name}`}>{renderAction(member)}</RowActions>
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
      {!blocked && dialog.value && (
        <ConfirmDialog
          {...(dialog.value.kind === "remove"
            ? {
                destructive: true,
                title: `Remove ${dialog.value.member.name}?`,
                description:
                  "They lose access to this organization’s conversations, projects, and tasks right away. You can invite them again later.",
                confirmLabel: "Remove member",
                errorDescription: "We couldn’t remove this member. Please try again.",
              }
            : {
                title: `Make ${dialog.value.member.name} ${articleRole(roleLabel(dialog.value.role))}?`,
                description: `${dialog.value.member.name} is ${articleRole(roleLabel(dialog.value.member.role))} now. As ${articleRole(roleLabel(dialog.value.role))}, they can ${roleCapabilities[dialog.value.role]}`,
                confirmLabel: `Make ${dialog.value.role}`,
                errorDescription: "We couldn’t change this role. Please try again.",
              })}
          pending={changing}
          error={changeRole.error ?? removeMember.error}
          onClose={close}
          onRestoreFocus={dialog.restoreFocus}
          onConfirm={() => {
            const pending = dialog.value!;
            const onSuccess = () => {
              toast.success(pending.kind === "role" ? "Role changed" : "Member removed");
              close();
            };
            if (pending.kind === "role")
              changeRole.mutate({ memberId: pending.member.id, role: pending.role }, { onSuccess });
            else removeMember.mutate(pending.member.id, { onSuccess });
          }}
        />
      )}
    </SettingsPanel>
  );
}

type RoleControl = {
  disabled: boolean;
  onRoleChange: (member: MemberRow, role: OrganizationRole) => void;
};

function MemberRole({ member, disabled, onRoleChange }: RoleControl & { member: MemberRow }) {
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

const column = createAppColumnHelper<MemberRow>();
const memberColumns = (roleControl: RoleControl) =>
  column.columns([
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
