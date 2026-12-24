import { z } from "zod";

/** Project instructions file each harness loads from its agent folder. */
export const harnessInstructionsFiles = {
  opencode: "AGENTS.md",
  claude: "AGENTS.md",
  codex: "AGENTS.md",
  antigravity: "AGENTS.md",
} as const;

/**
 * The lines around the managed part of an instructions file. Each write replaces only the text
 * between them; the rest of the file belongs to the agent and its owner.
 */
export const managedInstructionsMarkers = {
  begin: "<!-- BEGIN MANAGED INSTRUCTIONS: replaced automatically, edit outside this block -->",
  end: "<!-- END MANAGED INSTRUCTIONS -->",
} as const;

export type HarnessKind = keyof typeof harnessInstructionsFiles;
export const harnessSkillFolders = {
  claude: ".claude/skills",
  opencode: ".opencode/skills",
  codex: ".agents/skills",
  antigravity: ".agents/skills",
} as const satisfies Record<HarnessKind, string>;
// SAFETY: these keys come directly from the nonempty harness metadata above.
export const harnessKinds = Object.keys(harnessInstructionsFiles) as [
  HarnessKind,
  ...HarnessKind[],
];

export const harnessIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
