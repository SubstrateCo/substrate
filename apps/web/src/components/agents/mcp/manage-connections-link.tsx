import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentLink } from "@/lib/navigation/record-links";
import { ArrowRight } from "lucide-react";

export function ManageConnectionsLink() {
  const { organizationId } = useWorkspaceScope();
  return (
    <Button asChild variant="link" size="selection">
      <Link {...agentLink(organizationId, undefined, { section: "connections" })}>
        Manage connections <ArrowRight aria-hidden />
      </Link>
    </Button>
  );
}
