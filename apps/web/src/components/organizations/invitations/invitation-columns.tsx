import { roleLabel } from "@substrate/contracts/organizations/member-policy";

import { createAppColumnHelper, dateTimeColumn } from "../../table/index";
import { InvitationStatus } from "./invitation-details";
import { invitationState } from "./invitation-state";

export type InvitationDetail = { role: string; expired: boolean; expiresAt: Date | string };

/** Role, status and expiry columns, shared by the invitations an organization sent and received. */
export function invitationDetailColumns<T extends InvitationDetail>(status: (row: T) => string) {
  const column = createAppColumnHelper<T>();
  return column.columns([
    column.accessor((invitation) => roleLabel(invitation.role), {
      id: "role",
      header: "Role",
      meta: { width: "w-28" },
    }),
    column.accessor((invitation) => invitationState(status(invitation), invitation.expired).label, {
      id: "status",
      header: "Status",
      meta: { width: "w-28" },
      cell: ({ row }) => (
        <InvitationStatus status={status(row.original)} expired={row.original.expired} />
      ),
    }),
    dateTimeColumn<T>((invitation) => invitation.expiresAt, {
      id: "expiresAt",
      header: "Expires",
    }),
  ]);
}
