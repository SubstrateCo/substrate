import { useState } from "react";

import { ManagedCatalogDialog } from "@/components/agents/mcp/managed-catalog-dialog";
import { ManagedMcpSetupDialog } from "@/components/agents/mcp/managed-mcp-setup-dialog";
import type { ManagedMcpPreset } from "@/lib/agents/mcp/managed-presets";

export function AddCapabilityConnection({
  canPublish,
  onClose,
  onComplete,
}: {
  canPublish: boolean;
  onClose: () => void;
  onComplete: (connectionId: string) => void;
}) {
  const [tier, setTier] = useState<"workspace" | "personal">("personal");
  const [preset, setPreset] = useState<ManagedMcpPreset>();
  return preset ? (
    <ManagedMcpSetupDialog tier={tier} preset={preset} onClose={onClose} onComplete={onComplete} />
  ) : (
    <ManagedCatalogDialog
      tier={tier}
      canPublish={canPublish}
      onTierChange={setTier}
      onSelect={setPreset}
      onClose={onClose}
    />
  );
}
