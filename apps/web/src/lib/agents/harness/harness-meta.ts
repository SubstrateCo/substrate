import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { HarnessInspection } from "@substrate/contracts/harness-runtime";

export const harnessOptions: {
  value: AgentConfiguration["harness"];
  label: string;
  description: string;
}[] = [
  {
    value: "opencode",
    label: "OpenCode",
    description: "Open source. Works with models from many providers.",
  },
  {
    value: "claude",
    label: "Claude Code",
    description: "Anthropic’s agent. Uses your Claude plan or API key.",
  },
  {
    value: "codex",
    label: "Codex",
    description: "OpenAI’s agent. Uses your ChatGPT plan or API key.",
  },
  {
    value: "antigravity",
    label: "Google Antigravity",
    description: "Google’s agent. Uses your Google account.",
  },
];

export const harnessLabel = (harness: string) =>
  harnessOptions.find((option) => option.value === harness)?.label ?? harness;

/** What the owner can do about a harness on this desktop. */
export type HarnessSetupState =
  | { kind: "available"; version?: string; update?: { latest?: string; busy: boolean } }
  /** The owner installs the CLI from the vendor's guide; Substrate then detects it. */
  | { kind: "install"; docsUrl: string }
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
  const code = inspection.missing?.code;
  if (code === "not-installed" || code === "launcher-script")
    return { kind: "install", docsUrl: inspection.docsUrl };
  return {
    kind: "missing",
    message: inspection.missing?.message ?? "It cannot run on this desktop.",
    docsUrl: inspection.docsUrl,
  };
}
