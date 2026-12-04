import { useQuery } from "@tanstack/react-query";

import { createContext, useContext } from "react";

import { AppTable, createAppColumnHelper } from "../../table/index";
import { SettingsPanel } from "@/components/layout/settings-page";
import { useDeclineInvitationConfirm } from "@/components/organizations/invitations/accept/use-decline-invitation";
import { invitationDetailColumns } from "@/components/organizations/invitations/invitation-columns";
import {
  InvitationDetails,
  InvitationResponseButtons,
  InvitationSkeleton,
} from "@/components/organizations/invitations/invitation-details";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isInvitationExpired } from "@/lib/organizations/invitations";
import { resourceState } from "@/lib/resource-state";
import { userInvitationsQueryOptions } from "@/queries/organizations/invitations/options";
import { Mail } from "lucide-react";

type UserInvitation = {
  id: string;
  organizationName?: string;
  role: string;
  expiresAt: Date | string;
};

type InvitationRow = UserInvitation & { expired: boolean };
const column = createAppColumnHelper<InvitationRow>();
const emptyInvitations: UserInvitation[] = [];

function InvitationActions({
  invitation,
  declining,
  onDecline,
}: {
  invitation: InvitationRow;
  declining: boolean;
  onDecline: (invitation: UserInvitation) => void;
}) {
  return (
    <div className="flex gap-2">
      <InvitationResponseButtons
        id={invitation.id}
        name={invitation.organizationName || "this organization"}
        declining={declining}
        onDecline={() => onDecline(invitation)}
      />
    </div>
  );
}

const DeclineContext = createContext<{
  decliningId?: string;
  onDecline: (invitation: UserInvitation) => void;
}>({ onDecline: () => {} });

function ActionsCell({ invitation }: { invitation: InvitationRow }) {
  const { decliningId, onDecline } = useContext(DeclineContext);
  if (invitation.expired) return null;
  return (
    <div className="flex justify-end">
      <InvitationActions
        invitation={invitation}
        declining={decliningId === invitation.id}
        onDecline={onDecline}
      />
    </div>
  );
}

const columns = column.columns([
  column.accessor((invitation) => invitation.organizationName || "Organization", {
    id: "organization",
    header: "Organization",
    cell: ({ getValue }) => (
      <span className="block truncate" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  ...invitationDetailColumns<InvitationRow>(() => "pending"),
  column.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    meta: { align: "end", controls: true, width: "w-44" },
    cell: ({ row }) => <ActionsCell invitation={row.original} />,
  }),
]);

export function UserInvitations() {
  const invitations = useQuery(userInvitationsQueryOptions());
  const now = useExpiryTime(invitations.data?.map((item) => item.expiresAt));
  const decline = useDeclineInvitationConfirm();
  const data = (resourceState(invitations).data ?? emptyInvitations).map((invitation) => ({
    ...invitation,
    expired: isInvitationExpired(invitation.expiresAt, now),
  }));
  return (
    <SettingsPanel
      title="Your invitations"
      description="Invitations to join other workspaces, sent to your email address."
    >
      <DeclineContext value={{ decliningId: decline.pendingId, onDecline: decline.request }}>
        <AppTable
          name="Your invitations"
          columns={columns}
          data={data}
          getRowId={(row) => row.id}
          loading={invitations.isPending}
          loadingMessage="Loading your invitations"
          error={invitations.error}
          errorTitle="Couldn’t load your invitations"
          onRetry={() => void invitations.refetch()}
          empty={{
            variant: "compact",
            title: "No pending invitations",
            description: "When someone invites you to their workspace, you can review it here.",
            icon: Mail,
          }}
          mobileSkeleton={<InvitationSkeleton />}
          renderMobileRow={(invitation) => (
            <>
              <p className="font-medium wrap-anywhere">
                {invitation.organizationName || "Organization"}
              </p>
              <InvitationDetails invitation={invitation} status="pending" />
              {!invitation.expired && (
                <InvitationActions
                  invitation={invitation}
                  declining={decline.pendingId === invitation.id}
                  onDecline={decline.request}
                />
              )}
            </>
          )}
        />
      </DeclineContext>
      {decline.dialog}
    </SettingsPanel>
  );
}
