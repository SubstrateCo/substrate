import { useQuery } from "@tanstack/react-query";

import { listManagedConversations } from "../../api/conversations";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";

export const useConversationAdminAccess = useOrganizationAdmin;

export function useManagedConversations(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  const access = useConversationAdminAccess(organizationId);
  const list = useQuery({
    queryKey: messagingKeys.managed(scope),
    queryFn: ({ signal }) =>
      listManagedConversations({ organizationId: scope.organizationId }, signal),
    enabled: access.allowed,
    retry: false,
  });
  return { access, list };
}
