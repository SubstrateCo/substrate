import type {
  AgentRequestView,
  AgentWorkSessionView,
  AgentWorkTurnView,
  TurnOutputView,
} from "@substrate/contracts/agent-work";
import { contextTargetTypes, type ContextTargetType } from "@substrate/contracts/context/input";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { messageLink, recordLink } from "@/lib/navigation/record-links";

const opensAsRecord = (type: EntityType): type is ContextTargetType =>
  contextTargetTypes.some((target) => target === type);

/** Opens a record of any type that an agent created or changed. */
function agentRecordLink(organizationId: string, entityType: EntityType, entityId: string) {
  if (entityType === "channel") return messageLink(organizationId, entityId);
  return opensAsRecord(entityType)
    ? recordLink(organizationId, { entityType, entityId })
    : undefined;
}

/** The lowercase noun for one record of the type, such as "task". */
function recordNoun(entityType: EntityType) {
  return recordTypes[entityType].label.toLowerCase();
}

export function proposalResultLink(organizationId: string, request: AgentRequestView) {
  const outcome = request.proposal?.outcome;
  if (outcome?.status !== "executed") return undefined;
  const { receipt } = outcome;
  if (receipt.kind === "done") return undefined;
  if (receipt.kind === "message")
    return {
      link: messageLink(organizationId, receipt.conversationId, receipt.id),
      label: "Open the message",
    };
  if (receipt.deleted) return undefined;
  const link = agentRecordLink(organizationId, receipt.entityType, receipt.entityId);
  return link && { link, label: `Open the ${recordNoun(receipt.entityType)}` };
}

export function outputLink(organizationId: string, output: TurnOutputView) {
  if (output.kind === "record")
    return agentRecordLink(organizationId, output.entityType, output.id);
  if (output.kind !== "message") return undefined;
  return messageLink(organizationId, output.conversationId, output.id);
}

export function turnWorkLink(
  organizationId: string,
  turn: AgentWorkTurnView,
  session?: Pick<AgentWorkSessionView, "origin" | "destination" | "placeVisible">,
) {
  if (!turn.placeVisible) return undefined;
  const output = turn.outputs
    .filter((entry) => entry.kind === "message")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .at(0);
  if (output) return messageLink(organizationId, output.conversationId, output.id);
  const source = [...turn.sourceMessages]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .at(0);
  if (source) return messageLink(organizationId, source.conversationId, source.messageId);
  const place = session?.placeVisible && (session.destination ?? session.origin);
  return place
    ? messageLink(organizationId, place.conversationId, place.threadId ?? undefined)
    : undefined;
}

export function outputLabel(output: TurnOutputView) {
  if (output.kind === "message") return "Posted a message";
  if (output.kind === "request") return "Asked you";
  return `Created ${recordNoun(output.entityType)}`;
}
