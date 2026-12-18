import { useQuery } from "@tanstack/react-query";

import { RedirectUri } from "./form-fields";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { managedMcpOptions } from "@/queries/agents/managed-mcp";

export function ManagedOAuthCallback({ id }: { id: string }) {
  const { userId, organizationId } = useWorkspaceScope();
  const list = useQuery(managedMcpOptions(userId, organizationId));
  if (!list.data?.oauthRedirectUri)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {list.error
          ? "Couldn't load the server callback URL. Close and try again."
          : "Loading server callback URL…"}
      </p>
    );
  return <RedirectUri id={id} uri={list.data.oauthRedirectUri} />;
}
