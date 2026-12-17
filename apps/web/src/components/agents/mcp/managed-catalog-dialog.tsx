import { mcpCatalogCategories } from "@substrate/contracts/harness-runtime";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { matchesSearch } from "../device/configuration-sections";
import { CatalogCard } from "./add-connection-dialog";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { FilterBar, type FilterValue } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  managedCatalogEntries,
  managedCatalogPreset,
  type ManagedMcpPreset,
} from "@/lib/agents/mcp/managed-presets";
import { desktopMcpConnections } from "@/lib/desktop/agents/mcp-connections";
import { mcpCatalogLogosOptions } from "@/queries/agents/mcp-connections";
import { Blocks } from "lucide-react";

export function ManagedCatalogDialog({
  tier = "personal",
  canPublish = false,
  onTierChange,
  onSelect,
  onClose,
}: {
  tier?: "workspace" | "personal";
  canPublish?: boolean;
  onTierChange?: (tier: "workspace" | "personal") => void;
  onSelect: (preset: ManagedMcpPreset) => void;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const logos = useQuery(
    mcpCatalogLogosOptions(userId, desktopMcpConnections(organizationId)),
  ).data;
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValue<"category">>({});
  const category = filters.category;
  const entries = managedCatalogEntries.filter((entry) => {
    if (!matchesSearch(search, entry.name, entry.publisher, entry.description, entry.category))
      return false;
    if (!category?.values.length) return true;
    const matches = category.values.includes(entry.category);
    return category.operator === "is not" ? !matches : matches;
  });
  const modal = modalDialogProps({ onClose });
  return (
    <Dialog {...modal.root}>
      <DialogContent size="lg" {...modal.content}>
        <DialogHeader>
          <DialogTitle>Browse MCP catalog</DialogTitle>
          <DialogDescription>
            {tier === "workspace" ? "Workspace connections" : "Personal connections"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid min-w-0 gap-4 pt-1">
            {onTierChange && canPublish && (
              <SegmentedControl
                aria-label="Connection scope"
                value={tier}
                options={[
                  { value: "personal", label: "Personal" },
                  { value: "workspace", label: "Workspace" },
                ]}
                onValueChange={onTierChange}
              />
            )}
            <Input
              type="search"
              aria-label="Search MCP servers"
              placeholder={`Search ${managedCatalogEntries.length} servers`}
              maxLength={120}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <FilterBar
              aria-label="Catalog filters"
              fields={[
                {
                  id: "category",
                  kind: "option",
                  label: "Category",
                  icon: Blocks,
                  multiple: true,
                  options: mcpCatalogCategories.map((value) => ({ value, label: value })),
                },
              ]}
              value={filters}
              onValueChange={setFilters}
            />
            <ul aria-label="MCP servers" className="grid min-w-0 gap-2 sm:grid-cols-2">
              {entries.map((entry) => (
                <CatalogCard
                  key={entry.id}
                  entry={entry}
                  logo={logos?.[entry.id]}
                  added={false}
                  onSelect={() => onSelect(managedCatalogPreset(entry))}
                />
              ))}
              {entries.length === 0 && (
                <li className="text-sm text-muted-foreground sm:col-span-2">No servers match.</li>
              )}
            </ul>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
