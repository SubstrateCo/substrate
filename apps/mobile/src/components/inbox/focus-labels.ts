import type { AttentionGroup } from "@substrate/contracts/agent-work/presentation/attention/inbox";

import { Hand, MessageCircle, RotateCcw, type LucideIcon } from "lucide-react-native";

/** Why a decision needs the person, as the web Inbox says it. */
export const attentionReasons: Record<AttentionGroup, string> = {
  Questions: "Answer needed",
  Approvals: "Approval needed",
  Recovery: "Recovery needed",
};

export const attentionIcons: Record<AttentionGroup, LucideIcon> = {
  Questions: MessageCircle,
  Approvals: Hand,
  Recovery: RotateCcw,
};

export const invitationLabels = {
  sharing: { subject: "Connect", context: "Sharing request" },
  workspace: { subject: "Join", context: "Workspace invitation" },
} as const;

/** "Join Orbit Studio" or "Connect Orbit Studio". */
export function invitationSubject(invitation: {
  kind: keyof typeof invitationLabels;
  organizationName: string;
}) {
  return `${invitationLabels[invitation.kind].subject} ${invitation.organizationName}`;
}
