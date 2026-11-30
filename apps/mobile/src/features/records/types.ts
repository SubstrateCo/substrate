import type { RecordTarget } from "@/lib/navigation";

export type OnOpenRecord = (target: RecordTarget) => void;
export type OnOpenConversation = (conversationId: string, messageId?: string) => void;

export type WorkspaceScreenProps = { organizationId: string; onOpenRecord: OnOpenRecord };
