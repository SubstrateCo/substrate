import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { parseVersion } from "../acp/detect/detect.ts";
import { win32 } from "node:path";
import { z } from "zod";

export interface HarnessInstallSpec {
  /** The vendor's install guide. The owner installs the CLI from it. */
  docsUrl: string;
  /** Arguments of the CLI's own update command. It picks the right method for its install. */
  updateArgs: string[];
  /** Keeps the update command from prompting; Substrate gives it no input. */
  env?: Record<string, string>;
  /** Where the CLI itself reads its latest version. */
  latest: { url: string; parse(body: string): string | undefined };
}

/** A program run with arguments and no shell. display is what the user approves. */
export interface ResolvedCommand {
  command: string;
  args: string[];
  display: string;
  env?: Record<string, string>;
}

function readJson<T>(body: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.safeParse(JSON.parse(body)).data;
  } catch {
    return undefined;
  }
}

const codexRelease = z.object({ tag_name: z.string() });
const opencodeRelease = z.object({ version: z.string() });

export const installCatalog = {
  // https://code.claude.com/docs/en/setup
  claude: {
    docsUrl: "https://code.claude.com/docs/en/setup",
    updateArgs: ["update"],
    // install.sh reads this channel file; it holds only the version, as "2.1.336".
    latest: {
      url: "https://downloads.claude.ai/claude-code-releases/latest",
      parse: (body) => parseVersion(body.trim()),
    },
  },
  // https://developers.openai.com/codex/cli
  codex: {
    docsUrl: "https://developers.openai.com/codex/cli",
    updateArgs: ["update"],
    env: { CODEX_NON_INTERACTIVE: "1" },
    // The installers' release channel, as GitHub release JSON: tag_name "rust-v0.173.0".
    latest: {
      url: "https://releases.openai.com/codex/channels/latest",
      parse: (body) => parseVersion(readJson(body, codexRelease)?.tag_name ?? ""),
    },
  },
  // https://opencode.ai/docs
  opencode: {
    docsUrl: "https://opencode.ai/docs",
    updateArgs: ["upgrade"],
    // The URL opencode upgrade reads: {"version":"2.4.4",...}.
    latest: {
      url: "https://opencode.ai/update/api/latest/cli/npm",
      parse: (body) => parseVersion(readJson(body, opencodeRelease)?.version ?? ""),
    },
  },
} as const satisfies Record<HarnessKind, HarnessInstallSpec>;

/** The CLI's own update command. */
export function resolveUpdate(harness: HarnessKind, cli: string): ResolvedCommand {
  const spec: HarnessInstallSpec = installCatalog[harness];
  const name = win32.basename(cli).replace(/\.(exe|com)$/i, "");
  return {
    command: cli,
    args: [...spec.updateArgs],
    display: [name, ...spec.updateArgs].join(" "),
    env: spec.env ? { ...spec.env } : undefined,
  };
}
