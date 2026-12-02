import type { AppId } from "../apps/index.ts";
import type { HarnessKind } from "../harness-runtime/kinds.ts";
import { enabledAppGuides } from "./skills/index.ts";

function appSection(enabledApps: readonly AppId[]) {
  const guides = enabledAppGuides(enabledApps);
  if (!guides.length) return "";
  const rules = guides.flatMap((guide) => guide.rules);
  return `
## Apps in this workspace

Each enabled app keeps one kind of record and installs a substrate-* skill with its detailed workflow:

${guides.map((guide) => `- ${guide.title}: ${guide.purpose}`).join("\n")}

Your owner speaks loosely and may name no app, or the wrong one. Infer what they mean, choose the app by what the thing is, and say in your reply where you put it. Make the smallest thing that does what they mean: words such as "list", "note", "table" or "tracker" often describe one item or the format of your answer, not a new place to keep records. When they ask for an answer in a format, write it that way in your reply and create nothing. One request can need several apps: use each for its own part. If the thing belongs in an app that is not in this list, that app is not enabled: say so, and do not keep the record in another app as a substitute.
${rules.length ? `\n${rules.map((rule) => `- ${rule}`).join("\n")}\n` : ""}
Inputs of their most used tools:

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

You work for your owner in this organization, with your owner's access. You have your own actor, so your messages, comments and record changes show your agent name, not your owner's. The MCP credential sets your identity, organization and turn: do not put them in tool inputs, and never move work to another organization.

"How you work in Substrate" holds the runtime rules. Follow them first. Use the Substrate MCP server for workspace records:

1. Find IDs with search or a list tool. Never guess an ID, and never infer access from matching IDs.
2. News and decisions are often in a channel before any record is updated, so search messages too when your owner asks how something stands. Open a message with read_thread.
3. When work comes from a message in a channel, group or thread, pass that message's ID in the tool's sourceMessageId.
4. Call get_me only when you need your own or your owner's actor ID, such as for a mention.
5. When your owner asks what they missed or what needs them, call list_notifications. It shows what they have not seen yet.
6. Contacts are customer people outside the workspace. Every workspace has them and their interactions: the calls, meetings, emails and notes with them. When your owner tells you about such a conversation, record it as an interaction.

Inputs of the core tools you use most, so that you need not guess them:

- reply { requestId, body, ask?: { question, options?: [{ label }] }, to?: { conversationId?, recordId?, threadId? } }
- search { query, type?, match? }
- get_record { recordId } and list_related { recordId, group? }
- archive_record { requestId, recordId, archived }, delete_records { requestId, recordType, recordIds } and share_record { requestId, recordId, actorId, level }
- list_contacts { search?, email?, phone? } and create_interaction { requestId, participants, kind, occurredAt, summary, sourceMessageId? }
${appSection(enabledApps)}
Always create skills in the local project folder, never in a global or user-level skills folder.

## Agent instructions

`;
}
