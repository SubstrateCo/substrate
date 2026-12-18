import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { HarnessSetup } from "./harness-setup";
import { RuntimeChoice } from "./runtime-choice";
import { ModelList } from "@/components/agents/model-picker/model-list";
import { SettingsNote } from "@/components/layout/settings";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import type { HarnessReadiness } from "@/lib/agents/harness/harness-readiness";
import { Laptop } from "lucide-react";

/** Runtime picker paired with local harness setup (or remote reminder) and optional model list. */
export function RuntimeModelFields({
  harness,
  readiness,
  model,
  local = true,
  deviceName,
  onHarnessChange,
  onModelChange,
}: {
  harness: HarnessKind | undefined;
  readiness: Record<HarnessKind, HarnessReadiness>;
  model?: string;
  local?: boolean;
  deviceName?: string;
  onHarnessChange: (harness: HarnessKind) => void;
  onModelChange?: (model: string | undefined) => void;
}) {
  return (
    <>
      <RuntimeChoice value={harness} readiness={readiness} onValueChange={onHarnessChange} />
      {harness &&
        (local ? (
          <HarnessSetup key={harness} harness={harness} />
        ) : (
          <SettingsNote icon={<Laptop />}>
            Make sure {harnessLabel(harness)} is installed and signed in on{" "}
            {deviceName ?? "your home desktop"}. This device can’t check its setup.
          </SettingsNote>
        ))}
      {harness && onModelChange && (
        <ModelList inline local={local} harness={harness} model={model} onSelect={onModelChange} />
      )}
    </>
  );
}
