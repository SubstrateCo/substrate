import {
  isOwner,
  ownerCandidates as hostOwnerCandidates,
} from "@substrate/contracts/messaging/permissions";

import type { Conversation } from "../types";
import { humanMembers } from "./conversation-rules";

export function leaveOwnerCandidates(conversation: Conversation, viewerId: string) {
  if (!isOwner(conversation, viewerId)) return [];
  return ownerCandidates(conversation);
}

export function ownerCandidates(
  conversation: Pick<Conversation, "members" | "organizationId" | "createdBy">,
) {
  return humanMembers(hostOwnerCandidates(conversation));
}
