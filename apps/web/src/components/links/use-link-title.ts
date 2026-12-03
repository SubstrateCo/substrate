import { useQuery } from "@tanstack/react-query";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { linkMetadataOptions } from "@/queries/links/metadata";

export function useLinkTitle(href: string, enabled = true) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery({
    ...linkMetadataOptions(organizationId, href),
    enabled: enabled && /^https?:\/\//i.test(href),
  });
  return query.data?.title;
}
