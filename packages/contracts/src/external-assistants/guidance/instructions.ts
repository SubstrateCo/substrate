import type { AppId } from "../../apps/index.ts";
import { appSection } from "../../agent-tools/defaults.ts";
import { externalRulesSkillName, externalSkills } from "./skills.ts";
import { adaptForExternal } from "./substitutions.ts";
import { EXTERNAL_GUIDANCE_VERSION } from "./version.ts";

/** Some clients read only the start of the instructions, so the key points come first. */
export const EXTERNAL_INSTRUCTIONS_HEAD_LIMIT = 512;

/** The key points. Holds no variable text, so nothing can push them past the limit. */
export const externalInstructionsHead =
  "You are an assistant for one owner in a Substrate workspace, with their access. Call get_overview first. " +
  "Work arrives as inbox items: call get_inbox until nextCursor is null, then get_item_context { itemId } for each item. " +
  "Answer only with reply { itemId, body, requestId }, which posts in a thread, or call acknowledge_item when no answer is right. " +
  "Load workflows with get_skill { name }. Find other operations with search, and run them with execute { name, input }.";

/** The MCP server instructions for an external assistant. */
export function externalInstructions(input: {
  assistantName: string;
  ownerName: string;
  organizationName: string;
  enabledApps: readonly AppId[];
  ownerInstructions: string;
}): string {
  const skills = externalSkills(input.enabledApps)
    .map((skill) => `- ${skill.name}: ${skill.description}`)
    .join("\n");
  const ownerInstructions = input.ownerInstructions.trim();
  return `${externalInstructionsHead}

# Substrate workspace

Assistant: ${JSON.stringify(input.assistantName)}
Owner: ${JSON.stringify(input.ownerName)}
Organization: ${JSON.stringify(input.organizationName)}
Guidance version: ${EXTERNAL_GUIDANCE_VERSION}

The full rules are in get_skill { name: "${externalRulesSkillName}" }. Follow them first.
${adaptForExternal("apps", appSection(input.enabledApps))}
## Skills

Load one with get_skill { name } before work with several steps in its domain:

${skills}
${
  ownerInstructions
    ? `
## Your owner's instructions

Your owner wrote these instructions for you. Follow them within the rules above.

${ownerInstructions}
`
    : ""
}`;
}
