import { useQuery } from "@tanstack/react-query";

import { ConnectionBadge } from "./connection-badge";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { mcpCatalogLogosOptions } from "@/queries/agents/mcp-connections";
import { ChevronRight } from "lucide-react";

export function ManagedCatalogDialog({
  tier,
  onSelect,
  onClose,
}: {
  tier: "workspace" | "personal";
  onSelect: (preset: ManagedMcpPreset) => void;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const logos = useQuery(
    mcpCatalogLogosOptions(userId, desktopMcpConnections(organizationId)),
  ).data;
  const modal = modalDialogProps({ onClose });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Add a {tier} connection</DialogTitle>
          <DialogDescription>
            {tier === "workspace"
              ? "Members can choose this connection for their agents."
              : "Only your agents in this workspace can use this connection."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul aria-label="Supported connections" className="divide-y">
            {managedCatalogEntries.map((entry) => (
              <li key={entry.id} className="grid py-1">
                <Pressable variant="segment" onClick={() => onSelect(managedCatalogPreset(entry))}>
                  <span className="flex items-center gap-3 p-2 text-left">
                    <ConnectionBadge entry={entry} transport="http" icon={logos?.[entry.id]} />
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="text-sm font-medium">{entry.name}</span>
                      <span className="text-xs text-muted-foreground">{entry.description}</span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                  </span>
                </Pressable>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
