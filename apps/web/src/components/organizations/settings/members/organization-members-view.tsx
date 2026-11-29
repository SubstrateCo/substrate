import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { useMemo, useRef, type ReactNode } from "react";

import { MemberMobileRow } from "./member-mobile-row";
import { memberColumns, type MemberRowData } from "./member-row";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { useStateDialog } from "@/components/feedback/use-state-dialog";
import { RowAction, RowActions } from "@/components/layout/row-actions";
import { SettingsPanel } from "@/components/layout/settings-page";
import { AppTable } from "@/components/table";
import { roleLabel } from "@/lib/organizations/member-policy";
import type { ResourceState } from "@/lib/resource-state";
import { UserMinus, Users } from "lucide-react";

type PendingChange =
  | { kind: "role"; member: MemberRowData; role: OrganizationRole }
  | { kind: "remove"; member: MemberRowData };

const roleCapabilities: Record<OrganizationRole, string> = {
  member: "work in the channels and projects they are added to.",
  admin: "manage settings and resource cleanup, invite people, and remove members.",
  owner: "manage invitations, roles, and other owners.",
};

type OrganizationMembersProps = {
  resource: ResourceState<{ organizationName: string; members: MemberRowData[] }>;
  onRetry: () => void;
  inviteAction?: ReactNode;
  changing: boolean;
  changeError?: Error | null;
  onChangeRole: (memberId: string, role: OrganizationRole, onDone: () => void) => void;
  onRemove: (memberId: string, onDone: () => void) => void;
  onResetChange: () => void;
};

export function OrganizationMembers({
  resource,
  onRetry,
  inviteAction,
  changing,
  changeError,
  onChangeRole,
  onRemove,
  onResetChange,
}: OrganizationMembersProps) {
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
    onResetChange();
  };
  const columns = useMemo(
    () =>
      memberColumns({
        disabled: changing,
        onRoleChange: (member, role) => confirm({ kind: "role", member, role }),
      }),
    [changing, confirm],
  );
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
      description={membersDescription(resource.data)}
      actions={blocked ? undefined : inviteAction}
    >
      <div ref={list} tabIndex={-1} className="space-y-3">
        {resource.status === "stale" && (
          <StaleNotice title="This list may be out of date." onRetry={onRetry} />
        )}
        <AppTable
          name="Members"
          columns={columns}
          data={resource.data?.members ?? []}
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
          renderMobileRow={(member) => (
            <MemberMobileRow
              member={member}
              disabled={changing}
              onRoleChange={(target, role) => confirm({ kind: "role", member: target, role })}
              actions={
                <RowActions label={rowActions.label(member)}>
                  {rowActions.render(member)}
                </RowActions>
              }
            />
          )}
        />
      </div>
      {!blocked && confirming && (
        <MemberChangeDialog
          change={confirming}
          changing={changing}
          changeError={changeError}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onChangeRole={onChangeRole}
          onRemove={onRemove}
        />
      )}
    </SettingsPanel>
  );
}

function membersDescription(
  loaded: { organizationName: string; members: MemberRowData[] } | undefined,
) {
  if (!loaded) return "People in this organization and what they can do.";
  const count = loaded.members.length;
  return `${count} ${count === 1 ? "person" : "people"} in ${loaded.organizationName || "this organization"}.`;
}

function MemberChangeDialog({
  change,
  changing,
  changeError,
  onClose,
  onRestoreFocus,
  onChangeRole,
  onRemove,
}: Pick<OrganizationMembersProps, "changing" | "changeError" | "onChangeRole" | "onRemove"> & {
  change: PendingChange;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const { member } = change;
  const common = { pending: changing, error: changeError, onClose, onRestoreFocus };
  if (change.kind === "remove") {
    return (
      <ConfirmDialog
        {...common}
        destructive
        title={`Remove ${member.name}?`}
        description="They lose access to this organization’s conversations, projects, and tasks right away. You can invite them again later."
        confirmLabel="Remove member"
        errorDescription="We couldn’t remove this member. Please try again."
        onConfirm={() => onRemove(member.id, onClose)}
      />
    );
  }
  const { role } = change;
  const currentRole = roleLabel(member.role).toLowerCase();
  const nextRole = `${role === "admin" ? "an" : "a"} ${roleLabel(role).toLowerCase()}`;
  return (
    <ConfirmDialog
      {...common}
      title={`Make ${member.name} ${nextRole}?`}
      description={`${member.name} is ${currentRole === "admin" ? "an" : "a"} ${currentRole} now. As ${nextRole}, they can ${roleCapabilities[role]}`}
      confirmLabel={`Make ${role}`}
      errorDescription="We couldn’t change this role. Please try again."
      onConfirm={() => onChangeRole(member.id, role, onClose)}
    />
  );
}
