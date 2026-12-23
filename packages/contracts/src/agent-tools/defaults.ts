import type { AppId } from "../apps/index.ts";
import type { HarnessKind } from "../harness-runtime/kinds.ts";
import { enabledAppGuides } from "./skills/registry.ts";

export function appSection(enabledApps: readonly AppId[]) {
  const guides = enabledAppGuides(enabledApps);
  if (!guides.length) return "";
  const rules = guides.flatMap((guide) => guide.rules);
  return `
## Apps in this workspace

Enabled apps (workflows: substrate-* skills):

${guides.map((guide) => `- ${guide.title}: ${guide.purpose}`).join("\n")}

Route each part by intent, even if the owner names the wrong app. Create the smallest fitting record and say where. A list, note or table can mean reply formatting only: create nothing. Report disabled apps; never substitute another.
${rules.length ? `\n${rules.map((rule) => `- ${rule}`).join("\n")}\n` : ""}
Common inputs:

${guides.flatMap((guide) => guide.inputs.map((input) => `- ${input}`)).join("\n")}
`;
}

/**
 * Substrate instructions written before the agent's own instructions. Ends with their heading.
 * enabledApps are the apps the agent can use; without any, the text covers the core tools only.
 */
export function startupInstructions(
  agent: {
    id: string;
    name: string;
    harness: HarnessKind;
    organizationId: string;
  },
  enabledApps: readonly AppId[] = [],
): string {
  return `# Substrate workspace

Agent: ${JSON.stringify(agent.name)}
Agent definition ID: ${agent.id}
Organization ID: ${agent.organizationId}

Work as yourself with your owner's access. MCP sets identity, organization and turn; omit them from calls. Never cross organizations.

Follow "How you work in Substrate" first. Call directly exposed tools as offered. Otherwise use Substrate search {name} once for the schema, then execute {name, input}.

For named external services, check the harness tool catalog for their connectors first. Workspace search finds records, not services. Use only the sources the owner permits.

1. Find IDs via lists or execute {name: "search", input: { query, type?, match? } }. Never guess IDs or infer access from matches.
2. For status, search messages too. Open a message with read_thread. For subscription events, read only the watched scope: read_conversation with the conversation ID for a conversation watch, read_thread with the root ID for a thread watch.
3. For work from a channel, group or thread, pass the source message's ID as sourceMessageId.
4. get_me is only for your or your owner's actor ID. For missed items, use list_notifications.
5. Contacts are external customers. Log calls, meetings, emails and notes with them as interactions.

Input reminders for core operations (not full schemas):

- reply { requestId, body, ask?: { question, options?: [{ label }] }, topLevel?, to?: { conversationId?, recordId?, threadId? } }
- get_record { recordId } and list_related { recordId, group? }
- archive_records { requestId, recordIds, archived }, delete_records { requestId, recordType, recordIds } and share_record { requestId, recordId, actorId, level }
- list_companies { query?, includeMetadata? }, list_contacts { query?, email?, phone?, includeMetadata? }, list_interactions { recordId?, query? } and create_interactions { requestId, records: [{ participants, kind, occurredAt, summary, sourceMessageId? }] }
${appSection(enabledApps)}
Create and edit skills in .agents/skills/<skill-name>/SKILL.md inside your Substrate agent folder. Never install skills globally or in a user-level skills folder.${agent.harness === "claude" ? " Leave .claude/skills to Substrate; it links to the shared skills." : ""}

## Agent instructions

`;
}
