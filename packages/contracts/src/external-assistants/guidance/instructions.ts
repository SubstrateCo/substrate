import { appSection } from "../../agent-tools/defaults.ts";
import type { AppId } from "../../apps/index.ts";
import { identityName } from "../../harness-runtime/mcp/server-identity.ts";
import { externalRulesSkillName, externalSkills } from "./skills.ts";
import { adaptForExternal } from "./substitutions.ts";
import { EXTERNAL_GUIDANCE_VERSION } from "./version.ts";

/** Some clients read only the start of the instructions, so the key points come first. */
export const EXTERNAL_INSTRUCTIONS_HEAD_LIMIT = 512;

/**
 * The key points, after the identity sentence. Fixed text: with each name cut to
 * serverIdentityNameLimit, the identity sentence and these points always fit in the head limit.
 */
export const externalInstructionsHead =
  "Call get_overview first. " +
  "Work arrives as inbox items: page get_inbox until nextCursor is null, and read each item with get_item_context. " +
  "Answer only with reply, which posts in a thread, or with acknowledge_item. " +
  "Load workflows with get_skill. Find other operations with search, and run them with execute.";

/** Right after the head, for an assistant that connects to several workspaces. */
export const externalMultiServerSentence =
  "If you are connected to more than one Substrate server, choose the one whose workspace the request names; each server is one assistant in one workspace.";

interface ExternalIdentity {
  assistantName: string;
  ownerName: string;
  organizationName: string;
}

/** The first sentence of the instructions: which assistant and workspace this server is. */
export function externalIdentitySentence(input: ExternalIdentity): string {
  return `This server is "${identityName(input.assistantName)}", an assistant in the "${identityName(input.organizationName)}" workspace of Substrate, owned by "${identityName(input.ownerName)}".`;
}

/**
 * The human fields of serverInfo. Clients show title when several servers are connected; name
 * stays the stable machine name.
 */
export function externalServerInfo(input: ExternalIdentity) {
  const workspace = identityName(input.organizationName);
  return {
    title: `Substrate · ${workspace}`,
    description: `"${identityName(input.assistantName)}" in the "${workspace}" workspace of Substrate.`,
  };
}

/** The MCP server instructions for an external assistant. */
export function externalInstructions(
  input: ExternalIdentity & { enabledApps: readonly AppId[]; ownerInstructions: string },
): string {
  const skills = externalSkills(input.enabledApps)
    .map((skill) => `- ${skill.name}: ${skill.description}`)
    .join("\n");
  const ownerInstructions = input.ownerInstructions.trim();
  return `${externalIdentitySentence(input)} ${externalInstructionsHead} ${externalMultiServerSentence}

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
