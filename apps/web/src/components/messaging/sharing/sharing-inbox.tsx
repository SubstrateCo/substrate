import { useQuery } from "@tanstack/react-query";

import { ErrorState } from "@/components/feedback/states/error-state";
import { SidebarNav } from "@/components/layout/page-layout";
import { connectionOptions } from "@/queries/connections/options";
import { sharingInboxOptions } from "@/queries/messaging/sharing/options";
import { Globe, Inbox } from "lucide-react";

export function SharingInbox({ organizationId }: { organizationId: string }) {
  const sharing = useQuery(sharingInboxOptions(organizationId));
  const connections = useQuery(connectionOptions(organizationId));
  if (sharing.error || connections.error)
    return (
      <ErrorState
        variant="inline"
        title="Couldn’t load invitations"
        onRetry={() => {
          void sharing.refetch();
          void connections.refetch();
        }}
      />
    );
  const items = [
    ...(connections.data?.invitations ?? [])
      .filter((invite) => invite.incoming)
      .map((invite) => ({
        key: invite.id,
        label: `Connect ${invite.organizationName}`,
        icon: Globe,
        link: { to: "/accept-sharing/$invitationId" as const, params: { invitationId: invite.id } },
      })),
    ...(sharing.data ?? []).map((invite) => ({
      key: invite.id,
      label: `Join ${invite.name ?? "a conversation"}`,
      icon: Inbox,
      link: { to: "/accept-sharing/$invitationId" as const, params: { invitationId: invite.id } },
    })),
  ];
  if (!items.length) return null;
  return (
    <SidebarNav
      label="Sharing invitations"
      groups={[{ label: `Invitations (${items.length})`, items }]}
    />
  );
}
