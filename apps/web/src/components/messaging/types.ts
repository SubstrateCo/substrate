import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import type { ActorType } from "@substrate/contracts/records";

import type { Message as ApiMessage } from "@/api/messaging/requests";

export type Message = {
  id: string;
  body: string;
  authorName: string;
  authorImage?: string | null;
  authorAvatar?: AgentAvatarCode | null;
  authorProvider?: ExternalProvider | null;
  authorActorEntityId?: string | null;
  authorType?: ActorType;
  authorExternal: boolean;
  createdAt: string | Date;
  editedAt?: string | Date | null;
  deletedAt?: string | Date | null;
  settledAt?: string | Date | null;
  threadId: string | null;
  replyCount: number;
  reactions: ApiMessage["reactions"];
};
