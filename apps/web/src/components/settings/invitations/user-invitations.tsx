import { AppTable, createAppColumnHelper } from "../../data-table/index";
import { SettingsPanel } from "@/components/layout/settings-page";
import { invitationDetailColumns } from "@/components/organizations/invitations/invitation-columns";
import {
  InvitationDetails,
  InvitationResponseButtons,
  InvitationSkeleton,
} from "@/components/organizations/invitations/invitation-details";
import { useUserInvitations } from "@/components/organizations/invitations/use-user-invitations";
import { Mail } from "lucide-react";

type InvitationRow = ReturnType<typeof useUserInvitations>["pending"][number];
const column = createAppColumnHelper<InvitationRow>();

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
]);

export function UserInvitations() {
  const { invitations, pending, decline } = useUserInvitations();
  const actions = (invitation: InvitationRow) =>
    !invitation.expired && (
      <div className="flex gap-2">
        <InvitationResponseButtons
          id={invitation.id}
          name={invitation.organizationName || "this organization"}
          declining={decline.pendingId === invitation.id}
          onDecline={() => decline.request(invitation)}
        />
      </div>
    );
  return (
    <SettingsPanel
      title="Your invitations"
      description="Invitations to join other workspaces, sent to your email address."
    >
      <AppTable
        name="Your invitations"
        columns={columns}
        data={pending}
        getRowId={(row) => row.id}
        loading={invitations.isPending}
        loadingMessage="Loading your invitations"
        error={invitations.error}
        errorTitle="Couldn’t load your invitations"
        onRetry={() => void invitations.refetch()}
        empty={{
          variant: "compact",
          title: "No pending invitations",
          icon: Mail,
        }}
        mobileSkeleton={<InvitationSkeleton />}
        rowActions={{
          label: () => "Invitation actions",
          width: "w-44",
          alwaysVisible: true,
          render: actions,
        }}
        renderMobileRow={(invitation) => (
          <>
            <p className="font-medium wrap-anywhere">
              {invitation.organizationName || "Organization"}
            </p>
            <InvitationDetails invitation={invitation} status="pending" />
            {actions(invitation)}
          </>
        )}
      />
      {decline.dialog}
    </SettingsPanel>
  );
}
