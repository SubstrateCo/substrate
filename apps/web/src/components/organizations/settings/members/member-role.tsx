import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import type { MemberRowData } from "./member-row";
import { OptionSelect } from "@/components/forms/option-select";
import { organizationRoles, primaryRole, roleLabel } from "@/lib/organizations/member-policy";

export function MemberRole({
  member,
  disabled,
  onRoleChange,
}: {
  member: MemberRowData;
  disabled: boolean;
  onRoleChange: (member: MemberRowData, role: OrganizationRole) => void;
}) {
  const role = primaryRole(member.role);
  if (!member.canChangeRole)
    return <span className="px-2.5 text-muted-foreground">{roleLabel(member.role)}</span>;
  return (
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
        className: "w-28",
        "aria-label": `Role for ${member.name}`,
      }}
    />
  );
}
