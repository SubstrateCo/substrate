import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AcpPrefixChannel } from "../api.ts";

type AcpLocate =
  | { kind: "native"; cli: string; args: string[] }
  | { kind: "adapter"; cli: string; package: string; bin: string; cliEnv: string };

export interface AcpManifestEntry {
  registryId: string;
  minVersion?: string;
  prefixChannel: AcpPrefixChannel;
  env?: Record<string, string>;
  locate: AcpLocate;
}

export const acpManifest = {
  claude: {
    registryId: "claude-acp",
    prefixChannel: "systemPrompt",
    locate: {
      kind: "adapter",
      cli: "claude",
      package: "@agentclientprotocol/claude-agent-acp",
      bin: "claude-agent-acp",
      // claude-agent-acp dist/claude-cli.js:20 spawns this CLI instead of its bundled one.
      cliEnv: "CLAUDE_CODE_EXECUTABLE",
    },
  },
  codex: {
    registryId: "codex-acp",
    prefixChannel: "systemPrompt",
    // codex-acp defaults to mode "agent" (approvalsReviewer: "auto_review"), which spawns the
    // Codex Guardian subagent on routine tool calls. "workspace-write" uses user approvals.
    env: { INITIAL_AGENT_MODE: "workspace-write" },
    locate: {
      kind: "adapter",
      cli: "codex",
      package: "@agentclientprotocol/codex-acp",
      bin: "codex-acp",
      // codex-acp startCodexConnection runs `<CODEX_PATH> app-server` (cross-spawn on Windows).
      cliEnv: "CODEX_PATH",
    },
  },
  opencode: {
    registryId: "opencode",
    minVersion: "2.3.2",
    prefixChannel: "instructions",
    locate: { kind: "native", cli: "opencode", args: ["acp"] },
  },
  antigravity: {
    registryId: "antigravity-acp",
    // 1.5.26 stopped storing client-provided MCP credentials in saved conversations.
    minVersion: "1.5.26",
    prefixChannel: "systemPrompt",
    locate: { kind: "native", cli: "agy", args: ["acp"] },
  },
} as const satisfies Record<HarnessKind, AcpManifestEntry>;
