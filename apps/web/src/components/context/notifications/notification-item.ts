import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { NotificationKind } from "@substrate/contracts/notifications/alerts";

import type { RecordLink } from "@/lib/navigation/record-links";

export type Notification = {
  id: string;
  kind: NotificationKind;
  title: string;
  actorName: string | null;
  actorImage: string | null;
  actorAvatar?: AgentAvatarCode | null;
  source: {
    kind: "record" | ConversationKind;
    name: string;
    private?: boolean;
  };
  excerpt: string | null;
  entityType: ContextTargetType | null;
  link: RecordLink;
  read: boolean;
  createdAt: string;
  count?: number;
  unreadCount?: number;
  otherActorCount?: number;
  mixedKinds?: boolean;
};
