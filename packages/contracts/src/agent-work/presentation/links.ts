import { contextTargetTypes, type ContextTargetType } from "../../context/input";
import { recordTypes, type EntityType } from "../../records/registry";
import type { AgentRequestView, TurnOutputView } from "../index";

/** How an app opens what agent work points at. Each app passes its own navigation. */
export interface WorkLinks<L> {
  /** A conversation, or one message in it. */
  message: (conversationId: string, messageId?: string) => L;
  /** A record of a type that opens as a record; `location` is a child record's container. */
  record: (record: {
    entityType: ContextTargetType;
    entityId: string;
    location?: string | null;
  }) => L;
  /** A project, or a task in its project. */
  work: (projectId: string, taskId?: string) => L;
}

const opensAsRecord = (type: EntityType): type is ContextTargetType =>
  contextTargetTypes.some((target) => target === type);

/** Opens a record of any type that an agent created or changed. */
function agentRecordLink<L>(links: WorkLinks<L>, entityType: EntityType, entityId: string) {
  return opensAsRecord(entityType) ? links.record({ entityType, entityId }) : undefined;
}

/** The lowercase noun for one record of the type, such as "task". */
function recordNoun(entityType: EntityType) {
  return recordTypes[entityType].label.toLowerCase();
}

export function proposalResultLink<L>(links: WorkLinks<L>, request: AgentRequestView) {
  const outcome = request.proposal?.outcome;
  if (outcome?.status !== "executed") return undefined;
  const { receipt } = outcome;
  if (receipt.kind === "done") return undefined;
  if (receipt.kind === "message")
    return {
      link: links.message(receipt.conversationId, receipt.id),
      label: "Open the message",
    };
  if (receipt.deleted) return undefined;
  const link = agentRecordLink(links, receipt.entityType, receipt.entityId);
  return link && { link, label: `Open the ${recordNoun(receipt.entityType)}` };
}

export function proposalSourceLink<L>(links: WorkLinks<L>, request: AgentRequestView) {
  const { place } = request;
  if (place.access !== "visible") return undefined;
  return {
    link: links.message(place.conversationId, place.anchorMessageId ?? undefined),
    label: place.conversationName,
  };
}

export function outputLink<L>(links: WorkLinks<L>, output: TurnOutputView) {
  if (output.kind === "record") return agentRecordLink(links, output.entityType, output.id);
  if (output.kind !== "message") return undefined;
  return links.message(output.conversationId, output.id);
}

export function outputLabel(output: TurnOutputView) {
  if (output.kind === "message") return "Posted a message";
  if (output.kind === "request") return "Asked you";
  return `Created ${recordNoun(output.entityType)}`;
}
