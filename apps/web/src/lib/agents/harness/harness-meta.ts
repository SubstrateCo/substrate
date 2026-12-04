import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessInspection } from "@substrate/contracts/harness-runtime";

export const harnessOptions: {
  value: AgentConfiguration["harness"];
  label: string;
}[] = [
  { value: "opencode", label: "OpenCode" },
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
];

export const harnessLabel = (harness: string) =>
  harnessOptions.find((option) => option.value === harness)?.label ?? harness;

/** What the owner can do about a harness on this desktop. */
export type HarnessSetupState =
  | { kind: "available"; version?: string; update?: { latest?: string; busy: boolean } }
  | { kind: "install"; command: string }
  | { kind: "update-required"; version?: string; busy: boolean }
  | { kind: "missing"; message: string; docsUrl: string };

export function harnessSetupState(inspection: HarnessInspection): HarnessSetupState {
  if (inspection.available)
    return {
      kind: "available",
      version: inspection.version,
      update: inspection.update && {
        latest: inspection.update.latest,
        busy: inspection.update.busy,
      },
    };
  if (inspection.update?.required)
    return { kind: "update-required", version: inspection.version, busy: inspection.update.busy };
  if (inspection.install) return { kind: "install", command: inspection.install.command };
  return {
    kind: "missing",
    message: inspection.missing?.message ?? "It cannot run on this desktop.",
    docsUrl: inspection.docsUrl,
  };
}
